import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import type { BacktestRequest, Candle, MarketOverviewPayload, StrategyPresetId, Timeframe } from './src/types/forex.ts';
import { ALL_TIMEFRAMES, marketEngine } from './server/marketEngine.ts';
import { institutionalIntelligence } from './server/institutionalIntelligence.ts';
import { macroAndHistoricalEngine } from './server/macroAndHistoricalEngine.ts';
import { microstructureEngine } from './server/microstructureEngine.ts';
import { mlEngine } from './server/mlEngine.ts';
import { quantDatabase } from './server/quantDatabase.ts';
import { riskAndBacktest } from './server/riskAndBacktest.ts';
import { riskGuardian } from './server/riskGuardian.ts';
import { securityAndAudit } from './server/securityAndAudit.ts';
import { smartEntryEngine } from './server/smartEntryEngine.ts';
import { askQuantAnalyst, generateSignalExplanation } from './server/aiAnalyst.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_TIMEFRAMES = new Set<Timeframe>(ALL_TIMEFRAMES);

function parseTimeframe(raw: unknown): Timeframe {
  if (typeof raw === 'string' && VALID_TIMEFRAMES.has(raw as Timeframe)) {
    return raw as Timeframe;
  }
  return 'M15';
}

function getBearerToken(req: express.Request): string | undefined {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return undefined;
  return auth.slice(7).trim() || undefined;
}

function safeTokenCompare(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function resolvePublicAppUrl(req: express.Request): string {
  if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto']?.toString().split(',')[0] ?? req.protocol;
  const host = req.headers['x-forwarded-host']?.toString().split(',')[0] ?? req.get('host') ?? 'localhost:3000';
  return `${proto}://${host}`;
}

function buildMt5BridgeScripts(baseUrl: string, token: string): {
  endpointUrl: string;
  mql5Code: string;
  pythonCode: string;
} {
  const endpointUrl = `${baseUrl}/api/mt5/tick`;

  const mql5Code = `//+------------------------------------------------------------------+
//|                                       ForexAIPro_MT5_Bridge.mq5  |
//|         Puente en Tiempo Real Directo de MetaTrader 5 a Web App  |
//+------------------------------------------------------------------+
#property copyright "FOREX AI PRO"
#property version   "1.00"
#property strict

input string InpServerUrl   = "${endpointUrl}";
input string InpBridgeToken = "${token}";
input int    InpTimerMs     = 1000;   // Frecuencia de envio (ms)
input int    InpCandlesCount = 90;    // Velas M15 sincronizadas

ulong g_lastTickSentMs = 0;
ulong g_lastCandlesSentMs = 0;

int OnInit()
  {
   EventSetMillisecondTimer(InpTimerMs);
   SendMarketSnapshot(true);
   return(INIT_SUCCEEDED);
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
  }

void OnTick()
  {
   ulong nowMs = GetTickCount64();
   if(nowMs - g_lastTickSentMs >= 600)
     {
      SendMarketSnapshot(false);
     }
  }

void OnTimer()
  {
   ulong nowMs = GetTickCount64();
   bool sendBars = (nowMs - g_lastCandlesSentMs >= 15000);
   SendMarketSnapshot(sendBars);
  }

void SendMarketSnapshot(bool includeCandles)
  {
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   if(bid <= 0.0 || ask <= 0.0) return;

   string brokerServer = AccountInfoString(ACCOUNT_SERVER);
   string accountLogin = IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   double balance      = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity       = AccountInfoDouble(ACCOUNT_EQUITY);
   double freeMargin   = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double marginLevel  = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);

   string candlesJson = "";
   if(includeCandles)
     {
      MqlRates rates[];
      ArraySetAsSeries(rates, false);
      int copied = CopyRates("EURUSD", PERIOD_M15, 0, InpCandlesCount, rates);
      if(copied <= 0) copied = CopyRates(_Symbol, PERIOD_M15, 0, InpCandlesCount, rates);
      if(copied > 10)
        {
         candlesJson = ",\\"timeframe\\":\\"M15\\",\\"candles\\":[";
         for(int i = 0; i < copied; i++)
           {
            if(i > 0) candlesJson += ",";
            candlesJson += StringFormat(
               "{\\"time\\":%I64d,\\"open\\":%.5f,\\"high\\":%.5f,\\"low\\":%.5f,\\"close\\":%.5f,\\"volume\\":%I64d}",
               (long)rates[i].time, rates[i].open, rates[i].high, rates[i].low, rates[i].close, rates[i].tick_volume
            );
           }
         candlesJson += "]";
         g_lastCandlesSentMs = GetTickCount64();
        }
     }

   string payload = StringFormat(
      "{\\"symbol\\":\\"%s\\",\\"bid\\":%.5f,\\"ask\\":%.5f,\\"brokerServer\\":\\"%s\\",\\"accountLogin\\":\\"%s\\",\\"balance\\":%.2f,\\"equity\\":%.2f,\\"freeMargin\\":%.2f,\\"marginLevel\\":%.2f%s}",
      _Symbol, bid, ask, brokerServer, accountLogin, balance, equity, freeMargin, marginLevel, candlesJson
   );

   char post[];
   char result[];
   string resHeaders;
   StringToCharArray(payload, post, 0, StringLen(payload), CP_UTF8);
   string headers = "Content-Type: application/json\\r\\nX-MT5-Token: " + InpBridgeToken + "\\r\\n";

   int code = WebRequest("POST", InpServerUrl, headers, 3000, post, result, resHeaders);
   if(code == 200)
     {
      g_lastTickSentMs = GetTickCount64();
     }
   else if(code == -1)
     {
      Print("Error WebRequest (", GetLastError(), "): Agregue ", InpServerUrl, " en Herramientas -> Opciones -> Asesores Expertos -> Permitir WebRequest.");
     }
  }
//+------------------------------------------------------------------+
`;

  const pythonCode = `"""
FOREX AI QUANT ENGINE — Conector Oficial MetaTrader 5 Python (Windows PC / VPS)
Implementa las 6 funciones oficiales MQL5 Python:
  symbol_info_tick(), copy_ticks_range(), copy_rates_range(),
  order_calc_profit(), order_calc_margin(), order_check()
Requisitos: pip install MetaTrader5 requests
"""
from datetime import datetime, timedelta, timezone
import time
import requests
import MetaTrader5 as mt5

ENDPOINT_URL = "${endpointUrl}"
BRIDGE_TOKEN = "${token}"
SYMBOL = "EURUSD"

if not mt5.initialize():
    raise RuntimeError(f"No se pudo conectar a MetaTrader 5 local: {mt5.last_error()}")

# Detectar sufijo del broker (ej. EURUSDm, EURUSD.raw, EURUSD.pro)
if not mt5.symbol_select(SYMBOL, True):
    candidates = [s.name for s in mt5.symbols_get() if "EURUSD" in s.name.upper()]
    if not candidates:
        raise RuntimeError("No se encontro el simbolo EURUSD en su terminal MT5.")
    SYMBOL = candidates[0]
    mt5.symbol_select(SYMBOL, True)

def validate_sell(h1_close: float, h1_ema50: float, m15_close: float, m15_ema50: float,
                  ema50_slope: float, lower_high: bool, lower_low: bool,
                  support_break: bool, bearish_retest: bool, rsi14: float,
                  spread_pips: float, max_spread_pips: float = 1.5) -> str:
    """Bloquea SELL si la tendencia H1/M15 es alcista o falta confirmación estructural."""
    if h1_close >= h1_ema50 or m15_close >= m15_ema50 or ema50_slope >= 0:
        return "WAIT"
    if not (lower_high and lower_low and support_break and bearish_retest):
        return "WAIT"
    if rsi14 > 58 or rsi14 < 32 or spread_pips > max_spread_pips:
        return "WAIT"
    return "SELL"

def preflight_order_diagnostics(symbol: str, bid: float, sl: float, tp: float, lots: float = 0.01):
    """Calcula margen, beneficio potencial y valida estructura antes de enviar orden."""
    margin_usd = mt5.order_calc_margin(mt5.ORDER_TYPE_BUY, symbol, lots, bid)
    profit_usd = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, symbol, lots, bid, tp)
    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": symbol,
        "volume": lots,
        "type": mt5.ORDER_TYPE_BUY,
        "price": bid,
        "sl": sl,
        "tp": tp,
        "deviation": 10,
        "magic": 202601,
        "comment": "FOREX_AI_QUANT_CHECK",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": mt5.ORDER_FILLING_IOC,
    }
    check = mt5.order_check(request)
    return {
        "marginUsd": float(margin_usd) if margin_usd is not None else None,
        "projectedProfitUsd": float(profit_usd) if profit_usd is not None else None,
        "orderCheckRetcode": int(check.retcode) if check is not None else -1,
    }

print(f"Conectado a MT5 ({mt5.account_info().server}) | Simbolo: {SYMBOL}")
last_candles_at = 0

while True:
    tick = mt5.symbol_info_tick(SYMBOL)
    acc = mt5.account_info()
    if tick and acc:
        utc_now = datetime.now(timezone.utc)
        # Muestreo de ticks reales recientes con copy_ticks_range()
        recent_ticks = mt5.copy_ticks_range(SYMBOL, utc_now - timedelta(seconds=10), utc_now, mt5.COPY_TICKS_ALL)
        diag = preflight_order_diagnostics(SYMBOL, float(tick.ask), float(tick.ask) - 0.0012, float(tick.ask) + 0.0020)

        payload = {
            "symbol": SYMBOL,
            "bid": float(tick.bid),
            "ask": float(tick.ask),
            "brokerServer": acc.server,
            "accountLogin": str(acc.login),
            "balance": float(acc.balance),
            "equity": float(acc.equity),
            "freeMargin": float(acc.margin_free),
            "marginLevel": float(acc.margin_level),
            "recentTicksCount": int(len(recent_ticks)) if recent_ticks is not None else 0,
            "mt5Diagnostics": diag,
        }
        now = time.time()
        if now - last_candles_at >= 15:
            # Velas OHLC exactas en UTC usando copy_rates_range()
            rates = mt5.copy_rates_range(SYMBOL, mt5.TIMEFRAME_M15, utc_now - timedelta(hours=36), utc_now)
            if rates is not None and len(rates) > 10:
                payload["timeframe"] = "M15"
                payload["candles"] = [
                    {
                        "time": int(r["time"]),
                        "open": float(r["open"]),
                        "high": float(r["high"]),
                        "low": float(r["low"]),
                        "close": float(r["close"]),
                        "volume": int(r["tick_volume"]),
                    }
                    for r in rates
                ]
                last_candles_at = now
        try:
            r = requests.post(
                ENDPOINT_URL,
                json=payload,
                headers={"X-MT5-Token": BRIDGE_TOKEN},
                timeout=3,
            )
            if r.status_code != 200:
                print("HTTP", r.status_code, r.text)
        except Exception as exc:
            print("Error de red:", exc)
    time.sleep(0.8)
`;

  return { endpointUrl, mql5Code, pythonCode };
}

function buildDataQualityTelemetry() {
  const eng = marketEngine.getEngineeringStats();
  return {
    utcNowIso: new Date().toISOString(),
    duplicateCandlesRemoved: eng.duplicateCandlesRemoved,
    missedTicksDetected: eng.missedTicksDetected,
    outOfRangeRejected: eng.outOfRangeRejected,
    mt5ReconnectCount: eng.mt5ReconnectCount,
    queuedSignalsCount: mlEngine.getQueuedSignalsCount(),
    feedLatencyMs: eng.feedLatencyMs,
    lastBackupAt: riskGuardian.getRuntimeState().lastBackupAt,
    activeModelVersion: quantDatabase.getActiveModelVersion().versionId,
    modelVersions: quantDatabase.getModelVersions(),
    candleSource: eng.candleSource,
    lastCandleSyncAt: eng.lastCandleSyncAt,
    candlesCountM15: eng.candlesCountM15,
  };
}

function buildOverview(tf: Timeframe): MarketOverviewPayload {
  const quote = marketEngine.getQuote();
  const technicals = marketEngine.analyzeAllTimeframes();
  const currentSignal = mlEngine.getCurrentSignal();
  const guardianAssessment = currentSignal.guardianAssessment ?? riskGuardian.getLastAssessment()!;
  const quantFeatures = tf === currentSignal.timeframe ? mlEngine.getQuantFeatures() : marketEngine.computeQuantFeatures(tf);
  const detailedRegime = tf === currentSignal.timeframe ? mlEngine.getDetailedRegime() : marketEngine.classifyDetailedRegime(tf);
  const activeBroker = riskAndBacktest.getActiveBroker();
  const modelDrift = mlEngine.getModelDrift();

  return {
    symbol: 'EUR/USD',
    bid: quote.bid,
    ask: quote.ask,
    spreadPips: quote.spreadPips,
    dataSource: quote.dataSource,
    lastTickTimestamp: quote.lastTickTimestamp,
    session: marketEngine.getSession(),
    serverTime: Date.now(),
    selectedTimeframe: tf,
    candles: marketEngine.getCandles(tf),
    technicals,
    currentSignal,
    signalHistory: mlEngine.getSignalHistory(),
    calendar: riskAndBacktest.getCalendar(),
    riskConfig: riskAndBacktest.getRiskConfig(),
    riskState: riskAndBacktest.getRiskState(),
    guardianConfig: riskGuardian.getConfig(),
    guardianState: riskGuardian.getRuntimeState(),
    guardianAssessment,
    brokers: riskAndBacktest.getBrokers(),
    mt5Bridge: marketEngine.getMt5Status(),
    notifications: mlEngine.getNotifications(),
    lastTrainedAt: riskAndBacktest.getLastTrainedAt(),
    driftAlert: modelDrift.status !== 'ESTABLE',
    quantConfig: mlEngine.getQuantConfig(),
    macroContext: macroAndHistoricalEngine.getSnapshot(),
    quantFeatures,
    detailedRegime,
    tripleBarrier: mlEngine.getTripleBarrier(),
    triConsensus: mlEngine.getTriConsensus(),
    dataQuality: buildDataQualityTelemetry(),
    pipelineStages: mlEngine.getPipelineStages(),
    databaseTables: quantDatabase.getTableStats(),
    strategyRanking: smartEntryEngine.getStrategyRanking(),
    abstentionTracker: smartEntryEngine.getAbstentionTracker(),
    microstructure: microstructureEngine.getMicrostructureSnapshot(quote.spreadPips),
    institutionalLiquidity: microstructureEngine.getInstitutionalLiquiditySummary(technicals.M15, quote.spreadPips),
    cotIntelligence: institutionalIntelligence.getCotSnapshot(),
    globalMacro: institutionalIntelligence.getGlobalMacro(),
    researchIntelligence: institutionalIntelligence.getResearchPayload(),
    modelDrift,
    executionQuality: microstructureEngine.getExecutionQuality(activeBroker.latencyMs),
    signalAutopsies: mlEngine.getSignalAutopsies(),
    quantResearch: mlEngine.getQuantResearchState(),
    autoTrades: mlEngine.getAutoTrades(tf),
    autoTradeStats: mlEngine.getAutoTradeStats(tf),
  };
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '2mb' }));

  // Pull real institutional FX candles + live Swissquote BBO + FRED/BCE/CFTC/RSS macro context on boot
  await Promise.race([
    (async () => {
      const [, macroSnap] = await Promise.all([
        marketEngine.refreshAllTimeframes(),
        macroAndHistoricalEngine.refreshAll(),
      ]);
      await institutionalIntelligence.refreshAll(macroSnap.fedFundsRatePct, macroSnap.ecbDepositRatePct);
      const tick = await marketEngine.fetchLiveSwissquoteTick();
      microstructureEngine.recordTick(tick.bid, tick.ask, tick.spreadPips, marketEngine.getQuote().dataSource);
      mlEngine.evaluateMarket('M15', false);
    })(),
    new Promise((resolve) => setTimeout(resolve, 6500)),
  ]);

  // Background 24/7 real-time market polling & trailing stop engine
  const sseClients = new Set<{ res: express.Response; tf: Timeframe }>();
  let tickCount = 0;

  const broadcastSseTick = (tick: { bid: number; ask: number; spreadPips: number }, includeInstitutional = false) => {
    const quote = marketEngine.getQuote();
    const mt5Bridge = marketEngine.getMt5Status();
    const dataQuality = buildDataQualityTelemetry();
    const pipelineStages = mlEngine.getPipelineStages();
    const databaseTables = quantDatabase.getTableStats();
    const tripleBarrier = mlEngine.getTripleBarrier();
    const triConsensus = mlEngine.getTriConsensus();
    const macroContext = macroAndHistoricalEngine.getSnapshot();
    const strategyRanking = smartEntryEngine.getStrategyRanking();
    const abstentionTracker = smartEntryEngine.getAbstentionTracker();
    const microstructure = microstructureEngine.getMicrostructureSnapshot(quote.spreadPips);
    const institutionalLiquidity = microstructureEngine.getInstitutionalLiquiditySummary(
      marketEngine.analyzeTimeframe('M15'),
      quote.spreadPips
    );
    const modelDrift = mlEngine.getModelDrift();
    const executionQuality = microstructureEngine.getExecutionQuality(riskAndBacktest.getActiveBroker().latencyMs);
    const signalAutopsies = mlEngine.getSignalAutopsies();

    for (const client of sseClients) {
      const candles = marketEngine.getCandles(client.tf);
      const lastCandle = candles[candles.length - 1];
      const sig = mlEngine.getCurrentSignal();
      const quantFeatures =
        client.tf === sig.timeframe ? mlEngine.getQuantFeatures() : marketEngine.computeQuantFeatures(client.tf);
      const detailedRegime =
        client.tf === sig.timeframe ? mlEngine.getDetailedRegime() : marketEngine.classifyDetailedRegime(client.tf);

      const basePayload: Record<string, unknown> = {
        bid: tick.bid,
        ask: tick.ask,
        spreadPips: tick.spreadPips,
        dataSource: quote.dataSource,
        lastTickTimestamp: quote.lastTickTimestamp,
        mt5Bridge,
        session: marketEngine.getSession(),
        serverTime: Date.now(),
        lastCandle,
        currentSignal: sig,
        riskState: riskAndBacktest.getRiskState(),
        guardianState: riskGuardian.getRuntimeState(),
        guardianAssessment: sig.guardianAssessment ?? riskGuardian.getLastAssessment(),
        notifications: mlEngine.getNotifications().slice(0, 6),
        quantFeatures,
        detailedRegime,
        tripleBarrier,
        triConsensus,
        dataQuality,
        pipelineStages,
        databaseTables,
        macroContext,
        strategyRanking,
        abstentionTracker,
        microstructure,
        institutionalLiquidity,
        modelDrift,
        executionQuality,
        signalAutopsies,
        quantConfig: mlEngine.getQuantConfig(),
        riskConfig: riskAndBacktest.getRiskConfig(),
        quantResearch: mlEngine.getQuantResearchState(),
        autoTrades: mlEngine.getAutoTrades(client.tf),
        autoTradeStats: mlEngine.getAutoTradeStats(client.tf),
      };
      if (includeInstitutional) {
        basePayload.cotIntelligence = institutionalIntelligence.getCotSnapshot();
        basePayload.globalMacro = institutionalIntelligence.getGlobalMacro();
        basePayload.researchIntelligence = institutionalIntelligence.getResearchPayload();
        basePayload.calendar = riskAndBacktest.getCalendar();
      }
      client.res.write(`event: tick\ndata: ${JSON.stringify(basePayload)}\n\n`);
    }
  };

  setInterval(() => {
    void (async () => {
      const tick = await marketEngine.fetchLiveSwissquoteTick();
      microstructureEngine.recordTick(tick.bid, tick.ask, tick.spreadPips, marketEngine.getQuote().dataSource);
      mlEngine.monitorTrailingAndPrice();
      riskGuardian.heartbeat();
      tickCount += 1;

      const autoOn = mlEngine.getQuantConfig().executionPolicy === 'auto_demo_controlled';
      if (tickCount % (autoOn ? 2 : 8) === 0) {
        mlEngine.evaluateMarket(mlEngine.getPreferredAutoTf(), false);
      }

      broadcastSseTick(tick, tickCount % 20 === 0);
    })();
  }, 1500);

  // Refresh full real OHLCV multi-timeframe candles every 180s (live ticks already update every 1.5s)
  setInterval(() => {
    if (!marketEngine.isMt5LiveActive()) {
      void marketEngine.refreshAllTimeframes(false);
    }
  }, 180000);

  // Refresh FRED + BCE macro context, CFTC COT, yields, correlations and CB RSS every 15m
  setInterval(() => {
    void (async () => {
      const macroSnap = await macroAndHistoricalEngine.refreshAll();
      await institutionalIntelligence.refreshAll(macroSnap.fedFundsRatePct, macroSnap.ecbDepositRatePct);
    })();
  }, 900000);

  // --- Market & ML Signal Endpoints ---
  app.get('/api/market/overview', (req, res) => {
    const tf = parseTimeframe(req.query.tf);
    res.json(buildOverview(tf));
  });

  app.get('/api/market/stream', (req, res) => {
    const tf = parseTimeframe(req.query.tf);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const client = { res, tf };
    sseClients.add(client);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, tf })}\n\n`);

    req.on('close', () => {
      sseClients.delete(client);
    });
  });

  app.post('/api/signals/evaluate', async (req, res) => {
    const tf = parseTimeframe(req.body?.timeframe);
    if (req.body?.refreshCandles) {
      await marketEngine.refreshAllTimeframes(true);
    }
    await marketEngine.fetchLiveSwissquoteTick();
    const signal = mlEngine.evaluateMarket(tf, true);
    res.json({
      signal,
      overview: buildOverview(tf),
    });
  });

  // --- Direct MetaTrader 5 Live Broker Bridge Endpoints ---
  app.get('/api/mt5/status', (_req, res) => {
    res.json({
      ok: true,
      mt5Bridge: marketEngine.getMt5Status(),
      quote: marketEngine.getQuote(),
    });
  });

  app.get('/api/mt5/config', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const bridgeToken = marketEngine.getMt5BridgeToken();
    const baseUrl = resolvePublicAppUrl(req);
    res.json({
      ok: true,
      token: bridgeToken,
      ...buildMt5BridgeScripts(baseUrl, bridgeToken),
    });
  });

  app.post('/api/mt5/token/rotate', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const nextToken = marketEngine.rotateMt5BridgeToken();
    securityAndAudit.appendAudit(
      'BROKER',
      'Token del puente MetaTrader 5 rotado',
      auth.actor,
      'Se generó un nuevo token secreto para el EA WebRequest / Script Python de MetaTrader 5.'
    );
    const baseUrl = resolvePublicAppUrl(req);
    res.json({
      ok: true,
      token: nextToken,
      ...buildMt5BridgeScripts(baseUrl, nextToken),
    });
  });

  app.post('/api/mt5/tick', (req, res) => {
    const headerToken =
      typeof req.headers['x-mt5-token'] === 'string'
        ? req.headers['x-mt5-token'].trim()
        : getBearerToken(req);
    if (!safeTokenCompare(headerToken, marketEngine.getMt5BridgeToken())) {
      res.status(401).json({ error: 'Token de puente MT5 inválido o ausente.' });
      return;
    }

    const body = req.body ?? {};
    const bid = Number(body.bid);
    const ask = Number(body.ask);
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0.5 || ask <= 0.5 || ask < bid) {
      res.status(400).json({ error: 'Cotización Bid/Ask inválida.' });
      return;
    }

    const wasConnected = marketEngine.isMt5LiveActive();
    const tf = body.timeframe ? parseTimeframe(body.timeframe) : undefined;
    const candles: Candle[] | undefined = Array.isArray(body.candles)
      ? body.candles
          .map((c: Record<string, unknown>) => ({
            time: Number(c?.time),
            open: Number(c?.open),
            high: Number(c?.high),
            low: Number(c?.low),
            close: Number(c?.close),
            volume: Number.isFinite(Number(c?.volume)) ? Number(c.volume) : 100,
          }))
          .filter((c: Candle) => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close))
      : undefined;

    const brokerServer = typeof body.brokerServer === 'string' ? body.brokerServer.trim() : undefined;
    const accountLogin = typeof body.accountLogin === 'string' ? body.accountLogin.trim() : undefined;
    const balance = typeof body.balance === 'number' ? body.balance : undefined;
    const equity = typeof body.equity === 'number' ? body.equity : undefined;
    const freeMargin = typeof body.freeMargin === 'number' ? body.freeMargin : undefined;
    const marginLevel = typeof body.marginLevel === 'number' ? body.marginLevel : undefined;

    marketEngine.ingestMt5Tick({
      bid,
      ask,
      brokerServer,
      accountLogin,
      balance,
      equity,
      freeMargin,
      marginLevel,
      timeframe: tf,
      candles,
    });

    riskAndBacktest.syncMt5LiveState(balance, brokerServer, accountLogin);

    if (!wasConnected) {
      securityAndAudit.appendAudit(
        'BROKER',
        `Puente MetaTrader 5 en vivo conectado (${brokerServer ?? 'MT5'})`,
        'MT5_BRIDGE',
        `Streaming directo activo · Bid ${bid.toFixed(5)} / Ask ${ask.toFixed(5)}${typeof balance === 'number' ? ` · Balance $${balance}` : ''}`
      );
      mlEngine.evaluateMarket('M15', false);
    }

    mlEngine.monitorTrailingAndPrice();
    const quote = marketEngine.getQuote();
    microstructureEngine.recordTick(quote.bid, quote.ask, quote.spreadPips, 'MT5_BROKER_DIRECTO');
    broadcastSseTick({ bid: quote.bid, ask: quote.ask, spreadPips: quote.spreadPips });

    res.json({
      ok: true,
      bid: quote.bid,
      ask: quote.ask,
      spreadPips: quote.spreadPips,
      ticksReceived: marketEngine.getMt5Status().ticksReceived,
    });
  });

  app.post('/api/signals/execute', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const result = mlEngine.executeCurrentSignalManually(auth.actor);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      signal: result.signal,
      riskState: riskAndBacktest.getRiskState(),
      signalHistory: mlEngine.getSignalHistory(),
    });
  });

  // --- Autonomous Demo Auto-Trading Endpoints ---
  app.post('/api/autotrade/toggle', async (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const tf = parseTimeframe(req.body?.timeframe);
    mlEngine.setPreferredAutoTf(tf);
    if (Array.isArray(req.body?.enabledPresets)) {
      mlEngine.updateQuantConfig(
        { enabledPresets: req.body.enabledPresets as StrategyPresetId[] },
        'OPERATOR_TERMINAL'
      );
    }
    const autoExecuteEnabled = mlEngine.toggleAutoExecution(enabled, 'OPERATOR_TERMINAL');
    if (autoExecuteEnabled) {
      await marketEngine.fetchLiveSwissquoteTick();
      mlEngine.evaluateMarket(tf, true);
    }
    res.json({
      ok: true,
      autoExecuteEnabled,
      overview: buildOverview(tf),
    });
  });

  app.post('/api/autotrade/presets', async (req, res) => {
    const tf = parseTimeframe(req.body?.timeframe);
    const validPresets = new Set<StrategyPresetId>([
      'sr_liquidity',
      'tendencia',
      'smart_multitf',
      'scalping_m1_m5',
      'ruptura_retesteo',
    ]);
    const rawPresets = Array.isArray(req.body?.enabledPresets) ? req.body.enabledPresets : [];
    const filtered = rawPresets.filter(
      (p: unknown): p is StrategyPresetId => typeof p === 'string' && validPresets.has(p as StrategyPresetId)
    );
    const enabledPresets: StrategyPresetId[] =
      filtered.length > 0 ? filtered : ['smart_multitf'];
    mlEngine.setPreferredAutoTf(tf);
    mlEngine.updateQuantConfig({ enabledPresets }, 'OPERATOR_TERMINAL');
    mlEngine.evaluateMarket(tf, true);
    res.json({
      ok: true,
      enabledPresets,
      overview: buildOverview(tf),
    });
  });

  app.post('/api/autotrade/close', (req, res) => {
    const tradeId = typeof req.body?.tradeId === 'string' ? req.body.tradeId.trim() : '';
    const tf = parseTimeframe(req.body?.timeframe);
    if (!tradeId) {
      res.status(400).json({ ok: false, error: 'Se requiere el ID de la operación a cerrar.' });
      return;
    }
    const result = mlEngine.closeAutoTradeManually(tradeId, 'OPERATOR_TERMINAL');
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error ?? 'No se pudo cerrar la operación.' });
      return;
    }
    res.json({
      ok: true,
      trade: result.trade,
      overview: buildOverview(tf),
    });
  });

  app.post('/api/notifications/test', (_req, res) => {
    const sig = mlEngine.getCurrentSignal();
    const item = mlEngine.pushNotification({
      type: sig.direction === 'ABSTENERSE' ? 'NOTICIA_ALTA' : 'NUEVA_SENAL',
      title: sig.direction === 'ABSTENERSE' ? 'ALERTA DE DISCIPLINA · ABSTENERSE' : `SEÑAL ${sig.direction} · EUR/USD`,
      symbol: 'EUR/USD',
      direction: sig.direction === 'ABSTENERSE' ? undefined : sig.direction,
      entry: sig.entry,
      stopLoss: sig.stopLoss,
      takeProfit: sig.takeProfit1,
      confidence: sig.confidence,
      confirmations: sig.confirmations.map((c) => `${c.label}: ${c.value}`),
      reason: sig.abstentionReason ?? `Prueba de alerta push sincronizada (Web + Móvil) · Confianza ${sig.confidence}%.`,
    });
    res.json({ ok: true, notification: item, notifications: mlEngine.getNotifications() });
  });

  app.post('/api/notifications/read-all', (_req, res) => {
    mlEngine.markAllNotificationsRead();
    res.json({ ok: true, notifications: mlEngine.getNotifications() });
  });

  // --- Explainable Gemini AI Endpoints ---
  app.post('/api/ai/explain', async (req, res) => {
    try {
      const tf = parseTimeframe(req.body?.timeframe);
      const technicals = marketEngine.analyzeAllTimeframes();
      const signal = mlEngine.getCurrentSignal();
      // Keep timeframe aligned with view if different
      const activeSignal = signal.timeframe === tf ? signal : mlEngine.evaluateMarket(tf, false);
      const explanation = await generateSignalExplanation(activeSignal, technicals);
      res.json({ ok: true, explanation });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al consultar Gemini API.';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.post('/api/ai/ask', async (req, res) => {
    try {
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question) {
        res.status(400).json({ ok: false, error: 'Escriba una consulta para el analista.' });
        return;
      }
      const technicals = marketEngine.analyzeAllTimeframes();
      const signal = mlEngine.getCurrentSignal();
      const result = await askQuantAnalyst(question, signal, technicals);
      res.json({ ok: true, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al consultar Gemini API.';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  // --- Risk, Capital, Calendar & Multi-Broker Endpoints ---
  app.post('/api/risk/config', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const updated = riskAndBacktest.updateRiskConfig(req.body ?? {}, auth.actor);
    const signal = mlEngine.evaluateMarket(parseTimeframe(req.body?.selectedTimeframe), false);
    res.json({ ok: true, riskConfig: updated, riskState: riskAndBacktest.getRiskState(), currentSignal: signal });
  });

  app.post('/api/risk/reset-breaker', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const riskState = riskAndBacktest.resetCircuitBreaker(auth.actor);
    const signal = mlEngine.evaluateMarket('M15', false);
    res.json({ ok: true, riskState, currentSignal: signal });
  });

  app.post('/api/calendar/simulate-news', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const active = Boolean(req.body?.active);
    if (active) {
      riskAndBacktest.triggerNewsFilterSimulation(15, auth.actor);
    } else {
      riskAndBacktest.clearNewsFilterSimulation(auth.actor);
    }
    const signal = mlEngine.evaluateMarket('M15', true);
    res.json({ ok: true, calendar: riskAndBacktest.getCalendar(), currentSignal: signal });
  });

  // --- Independent AI Risk Guardian Endpoints ---
  app.post('/api/guardian/config', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const body = req.body ?? {};
    if (typeof body.accountBalanceUsd === 'number') {
      riskAndBacktest.updateRiskConfig({ accountBalanceUsd: body.accountBalanceUsd }, auth.actor);
    }
    const result = riskGuardian.updateConfig(body, auth.actor, 'OPERATOR');
    if (!result.ok) {
      res.status(403).json({ error: result.error });
      return;
    }
    // Sync shared bounds
    riskAndBacktest.updateRiskConfig(
      {
        riskPerTradePct: result.config.standardRiskPct,
        maxDailyLossPct: result.config.maxDailyLossPct,
        maxTotalDrawdownPct: result.config.maxTotalDrawdownPct,
        maxConcurrentTrades: result.config.maxConcurrentTrades,
        maxSpreadPips: result.config.maxSpreadPips,
        newsBlockMinutes: result.config.newsBlockMinutes,
      },
      auth.actor
    );
    const signal = mlEngine.evaluateMarket(parseTimeframe(body.selectedTimeframe), false);
    res.json({
      ok: true,
      guardianConfig: result.config,
      guardianState: riskGuardian.getRuntimeState(),
      currentSignal: signal,
      overview: buildOverview(parseTimeframe(body.selectedTimeframe)),
    });
  });

  app.post('/api/guardian/kill-switch', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const active = Boolean(req.body?.active);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Activación manual de Kill Switch de emergencia.';
    const state = active
      ? riskGuardian.activateKillSwitch(reason, auth.actor)
      : riskGuardian.deactivateKillSwitch(auth.actor);

    if (active) {
      mlEngine.pushNotification({
        type: 'GUARDIAN_EMERGENCIA',
        title: 'KILL SWITCH · PROTECCIÓN NIVEL 3',
        symbol: 'EUR/USD',
        reason,
      });
    }
    quantDatabase.recordRiskEvent(active ? 'KILL_SWITCH_ON' : 'KILL_SWITCH_OFF', auth.actor, reason);
    const signal = mlEngine.evaluateMarket('M15', false);
    res.json({ ok: true, guardianState: state, currentSignal: signal, overview: buildOverview('M15') });
  });

  app.post('/api/guardian/fail-safe-test', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const healthy = Boolean(req.body?.healthy);
    const state = riskGuardian.triggerGuardianFailSafeTest(healthy, auth.actor);
    quantDatabase.recordRiskEvent('FAIL_SAFE_TEST', auth.actor, healthy ? 'Guardián restaurado a estado operativo.' : 'Simulación de caída del Guardián -> Bloqueo automático.');
    const signal = mlEngine.evaluateMarket('M15', false);
    res.json({ ok: true, guardianState: state, currentSignal: signal, overview: buildOverview('M15') });
  });

  app.post('/api/guardian/simulate-losses', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const losses = typeof req.body?.losses === 'number' ? req.body.losses : 2;
    const state = riskGuardian.simulateLossStreak(losses, auth.actor);
    quantDatabase.recordRiskEvent('LOSS_STREAK_CHECK', auth.actor, `Protocolo post-pérdida ejecutado (racha=${losses}).`);
    const tf = parseTimeframe(req.body?.selectedTimeframe);
    const signal = mlEngine.evaluateMarket(tf, false);
    res.json({ ok: true, guardianState: state, currentSignal: signal, overview: buildOverview(tf) });
  });

  app.post('/api/guardian/loss-audit', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const body = req.body ?? {};
    const timeframeUsed = parseTimeframe(body.timeframeUsed);
    const signalOrigin =
      body.signalOrigin === 'mt5_indicator' ||
      body.signalOrigin === 'python_ai' ||
      body.signalOrigin === 'chatgpt'
        ? body.signalOrigin
        : 'other';
    const hadSlTp =
      body.hadSlTp === 'both' || body.hadSlTp === 'sl_only' ? body.hadSlTp : 'none';
    const priorBalanceUsd =
      typeof body.priorBalanceUsd === 'number' && Number.isFinite(body.priorBalanceUsd) && body.priorBalanceUsd >= 100
        ? body.priorBalanceUsd
        : riskAndBacktest.getRiskConfig().accountBalanceUsd;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

    riskGuardian.submitLossAudit(
      {
        timeframeUsed,
        signalOrigin,
        hadSlTp,
        priorBalanceUsd,
        submittedAt: Date.now(),
        notes,
      },
      auth.actor
    );

    if (body.activateSuspension === true) {
      riskGuardian.simulateLossStreak(3, auth.actor);
      mlEngine.pushNotification({
        type: 'GUARDIAN_EMERGENCIA',
        title: 'SUSPENSIÓN OPERATIVA · 3 PÉRDIDAS',
        symbol: 'EUR/USD',
        reason: 'Señales operativas suspendidas tras auditoría de 3 pérdidas consecutivas (-$150.50). Requiere superar prueba Walk-Forward antes de reactivar.',
      });
    }

    quantDatabase.recordRiskEvent('LOSS_AUDIT_SUBMITTED', auth.actor, `Auditoría registrada: TF=${timeframeUsed}, Origen=${signalOrigin}, SL/TP=${hadSlTp}`);
    const tf = parseTimeframe(body.selectedTimeframe);
    const signal = mlEngine.evaluateMarket(tf, true);
    res.json({
      ok: true,
      guardianState: riskGuardian.getRuntimeState(),
      currentSignal: signal,
      overview: buildOverview(tf),
    });
  });

  app.post('/api/guardian/validate-reactivate', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }

    const tf = parseTimeframe(req.body?.selectedTimeframe);
    const backtest = riskAndBacktest.runBacktest({
      modelId: 'Ensemble',
      timeframe: 'M15',
      profile: 'conservador',
      spreadPips: 0.4,
      commissionPerLotUsd: 3.5,
      slippagePips: 0.2,
      lookbackBars: 1200,
    });

    const passed = backtest.profitFactor >= 1.05 && backtest.maxDrawdownPct <= 10 && backtest.abstainedSetups >= 20;
    const summary = `PF ${backtest.profitFactor} · MaxDD ${backtest.maxDrawdownPct}% · OOS ${backtest.outOfSampleWinRate}% · WAIT ${backtest.abstainedSetups}`;
    const outcome = riskGuardian.completeValidationAndReactivate(passed, summary, auth.actor);

    quantDatabase.recordRiskEvent(
      outcome.ok ? 'REACTIVATION_VALIDATED' : 'REACTIVATION_DENIED',
      auth.actor,
      summary
    );

    const signal = mlEngine.evaluateMarket(tf, true);
    res.status(outcome.ok ? 200 : 400).json({
      ok: outcome.ok,
      passed,
      error: outcome.error,
      backtest,
      guardianState: outcome.state,
      currentSignal: signal,
      overview: buildOverview(tf),
    });
  });

  app.post('/api/guardian/backup', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const backup = riskGuardian.createBackupSnapshot(auth.actor);
    res.json({ ok: true, ...backup, guardianState: riskGuardian.getRuntimeState() });
  });

  app.post('/api/brokers/connect', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const brokerId = typeof req.body?.brokerId === 'string' ? req.body.brokerId : '';
    const result = riskAndBacktest.connectBroker(
      brokerId,
      {
        accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : undefined,
        apiKey: typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined,
        endpoint: typeof req.body?.endpoint === 'string' ? req.body.endpoint : undefined,
      },
      auth.actor
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, brokers: riskAndBacktest.getBrokers() });
  });

  app.post('/api/brokers/ping', (req, res) => {
    const brokerId = typeof req.body?.brokerId === 'string' ? req.body.brokerId : '';
    const result = riskAndBacktest.pingBroker(brokerId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, latencyMs: result.latencyMs, brokers: riskAndBacktest.getBrokers() });
  });

  // --- Learning Lab (Backtesting & Retraining) ---
  app.post('/api/lab/backtest', (req, res) => {
    const body = req.body ?? {};
    const request: BacktestRequest = {
      modelId: typeof body.modelId === 'string' ? body.modelId : 'Ensemble',
      timeframe: parseTimeframe(body.timeframe),
      profile: body.profile === 'moderado' || body.profile === 'agresivo' ? body.profile : 'conservador',
      spreadPips: typeof body.spreadPips === 'number' ? Math.max(0.1, Math.min(3.0, body.spreadPips)) : 0.4,
      commissionPerLotUsd: typeof body.commissionPerLotUsd === 'number' ? Math.max(0, Math.min(15, body.commissionPerLotUsd)) : 3.5,
      slippagePips: typeof body.slippagePips === 'number' ? Math.max(0, Math.min(2.0, body.slippagePips)) : 0.2,
      lookbackBars: typeof body.lookbackBars === 'number' ? Math.max(200, Math.min(5000, body.lookbackBars)) : 1200,
    };
    const result = riskAndBacktest.runBacktest(request);
    res.json({ ok: true, result });
  });

  app.post('/api/lab/retrain', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const outcome = riskAndBacktest.retrainModels(auth.actor);
    res.json({ ok: true, ...outcome, dataQuality: buildDataQualityTelemetry() });
  });

  // --- FOREX AI QUANT ENGINE Config, Model Rollback, Macro & 12-Table Database ---
  app.post('/api/quant/config', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const updated = mlEngine.updateQuantConfig(req.body ?? {}, auth.actor);
    const tf = parseTimeframe(req.body?.selectedTimeframe);
    mlEngine.evaluateMarket(tf, false);
    res.json({ ok: true, quantConfig: updated, overview: buildOverview(tf) });
  });

  app.post('/api/quant/model/rollback', (req, res) => {
    const token = getBearerToken(req);
    const auth = securityAndAudit.requirePrivilegedAccess(token);
    if (!auth.ok) {
      res.status(401).json({ error: auth.error });
      return;
    }
    const versionId = typeof req.body?.versionId === 'string' ? req.body.versionId.trim() : '';
    const result = quantDatabase.rollbackModelVersion(versionId);
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    securityAndAudit.appendAudit(
      'LABORATORIO',
      `Rollback de modelo a versión ${versionId}`,
      auth.actor,
      `Versión activa restaurada: ${result.active?.algorithmBundle ?? versionId}`
    );
    res.json({ ok: true, active: result.active, dataQuality: buildDataQualityTelemetry() });
  });

  app.post('/api/macro/refresh', async (_req, res) => {
    const macroContext = await macroAndHistoricalEngine.refreshAll();
    await institutionalIntelligence.refreshAll(macroContext.fedFundsRatePct, macroContext.ecbDepositRatePct);
    mlEngine.evaluateMarket('M15', false);
    res.json({ ok: true, macroContext });
  });

  app.post('/api/intelligence/refresh', async (_req, res) => {
    const macroContext = await macroAndHistoricalEngine.refreshAll();
    await institutionalIntelligence.refreshAll(macroContext.fedFundsRatePct, macroContext.ecbDepositRatePct);
    mlEngine.evaluateMarket('M15', false);
    res.json({
      ok: true,
      overview: buildOverview('M15'),
    });
  });

  app.post('/api/risk/portfolio-exposure', (req, res) => {
    const raw = Array.isArray(req.body?.positions) ? req.body.positions : [];
    const positions = raw
      .slice(0, 10)
      .map((p: Record<string, unknown>) => ({
        symbol: typeof p?.symbol === 'string' ? p.symbol.toUpperCase().slice(0, 12) : 'EUR/USD',
        direction: p?.direction === 'SELL' ? ('SELL' as const) : ('BUY' as const),
        lots: Number.isFinite(Number(p?.lots)) ? Math.max(0.01, Math.min(20, Number(p.lots))) : 0.01,
      }));
    const check = institutionalIntelligence.evaluatePortfolioExposure(positions);
    res.json({ ok: true, check });
  });

  app.get('/api/quant/db/table', (req, res) => {
    const name = typeof req.query.name === 'string' ? req.query.name : 'trading_signals';
    res.json({
      ok: true,
      table: name,
      rows: quantDatabase.getTableRows(name, 25),
      tables: quantDatabase.getTableStats(),
    });
  });

  app.get('/api/quant/schema.sql', (_req, res) => {
    const sql = quantDatabase.generateSupabaseSqlSchema();
    res.setHeader('Content-Type', 'text/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="forex_ai_quant_supabase_rls.sql"');
    res.send(sql);
  });

  // --- Security, TOTP 2FA & Immutable Audit Log ---
  app.get('/api/security/status', (req, res) => {
    const token = getBearerToken(req);
    res.json(securityAndAudit.getStatus(token));
  });

  app.post('/api/security/claim', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email : 'operador@forexaipro.local';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = securityAndAudit.claimFirstRunPasscode(email, passcode);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      token: result.token,
      status: securityAndAudit.getStatus(result.token),
    });
  });

  app.post('/api/security/login', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode : undefined;
    const result = securityAndAudit.login(passcode, totpCode);
    if (!result.ok) {
      res.status(401).json({ error: result.error, requires2FA: Boolean(result.requires2FA) });
      return;
    }
    res.json({
      ok: true,
      token: result.token,
      status: securityAndAudit.getStatus(result.token),
    });
  });

  app.post('/api/security/logout', (req, res) => {
    const token = getBearerToken(req);
    securityAndAudit.logout(token);
    res.json({ ok: true, status: securityAndAudit.getStatus(undefined) });
  });

  app.post('/api/security/2fa/enroll', async (req, res) => {
    const token = getBearerToken(req);
    const session = securityAndAudit.getSession(token);
    if (!session) {
      res.status(401).json({ error: 'Inicie sesión de operador antes de configurar 2FA.' });
      return;
    }
    const enrollment = securityAndAudit.beginTotpEnrollment();
    const qrDataUrl = await QRCode.toDataURL(enrollment.otpauthUri, {
      margin: 1,
      width: 220,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    res.json({ ok: true, ...enrollment, qrDataUrl });
  });

  app.post('/api/security/2fa/confirm', (req, res) => {
    const token = getBearerToken(req);
    const session = securityAndAudit.getSession(token);
    if (!session) {
      res.status(401).json({ error: 'Sesión requerida.' });
      return;
    }
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const result = securityAndAudit.confirmTotpEnrollment(code, token);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, status: securityAndAudit.getStatus(token) });
  });

  app.post('/api/security/2fa/verify', (req, res) => {
    const token = getBearerToken(req);
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const result = securityAndAudit.verifySession2FA(code, token);
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }
    res.json({ ok: true, status: securityAndAudit.getStatus(token) });
  });

  app.post('/api/security/2fa/disable', (req, res) => {
    const token = getBearerToken(req);
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const result = securityAndAudit.disableTotp(code, token);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, status: securityAndAudit.getStatus(token) });
  });

  app.post('/api/security/platform-lock', (req, res) => {
    const token = getBearerToken(req);
    const locked = Boolean(req.body?.locked);
    const result = securityAndAudit.setFullPlatformLock(locked, token);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, status: securityAndAudit.getStatus(token) });
  });

  app.get('/api/audit', (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : 'TODAS';
    res.json({
      logs: securityAndAudit.getAuditLogs(category, 200),
      integrity: securityAndAudit.verifyAuditChain(),
    });
  });

  app.get('/api/audit/export', (_req, res) => {
    const csv = securityAndAudit.exportAuditCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="forex_ai_pro_audit_log.csv"');
    res.send(csv);
  });

  // --- Vite / Static SPA Middleware ---
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(__dirname, 'dist'));
  if (isProd) {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT ?? 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`FOREX AI PRO server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
