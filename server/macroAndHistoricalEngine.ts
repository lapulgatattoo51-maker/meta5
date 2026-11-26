import type { Candle, MacroContextSnapshot } from '../src/types/forex.ts';

interface CsvObservation {
  date: string;
  value: number;
}

function parseFredCsv(csvText: string): CsvObservation[] {
  const lines = csvText.trim().split(/\r?\n/);
  const out: CsvObservation[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const parts = lines[i].split(',');
    if (parts.length < 2) continue;
    const date = parts[0].trim();
    const val = Number(parts[1].trim());
    if (date && Number.isFinite(val)) {
      out.push({ date, value: val });
    }
  }
  return out;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 6000): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'FOREX-AI-QUANT-ENGINE/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

class MacroAndHistoricalEngine {
  private snapshot: MacroContextSnapshot = {
    fedFundsRatePct: null,
    fedDate: null,
    ecbDepositRatePct: null,
    ecbRateDate: null,
    rateDifferentialPct: null,
    usCpiIndex: null,
    usCpiDate: null,
    ezHicpYoYPct: null,
    ezHicpDate: null,
    ecbReferenceEurUsd: null,
    ecbReferenceDate: null,
    macroBias: 'NEUTRAL',
    summary: 'Sincronizando indicadores macroeconómicos de FRED y Banco Central Europeo...',
    lastUpdatedAt: 0,
    sources: {
      fredOk: false,
      ecbOk: false,
      historicalSeriesBars: 0,
    },
  };

  private historical5yDaily: Candle[] = [];
  private isRefreshing = false;

  public async refreshAll(): Promise<MacroContextSnapshot> {
    if (this.isRefreshing) return this.snapshot;
    this.isRefreshing = true;

    try {
      const [dffCsv, ecbDfrCsv, cpiCsv, ezHicpCsv, dexCsv, ecbExrCsv, yahoo5y] = await Promise.all([
        fetchTextWithTimeout('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFF'),
        fetchTextWithTimeout('https://fred.stlouisfed.org/graph/fredgraph.csv?id=ECBDFR'),
        fetchTextWithTimeout('https://fred.stlouisfed.org/graph/fredgraph.csv?id=CPIAUCSL'),
        fetchTextWithTimeout('https://fred.stlouisfed.org/graph/fredgraph.csv?id=EA19CPALTT01GYM'),
        fetchTextWithTimeout('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXUSEU'),
        fetchTextWithTimeout('https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?lastNObservations=5&format=csvdata', 7500),
        fetchTextWithTimeout('https://query1.finance.yahoo.com/v8/finance/chart/EURUSD=X?interval=1d&range=5y', 7500),
      ]);

      let fredOk = false;
      let ecbOk = false;

      const dff = dffCsv ? parseFredCsv(dffCsv) : [];
      const ecbDfr = ecbDfrCsv ? parseFredCsv(ecbDfrCsv) : [];
      const usCpi = cpiCsv ? parseFredCsv(cpiCsv) : [];
      const ezHicp = ezHicpCsv ? parseFredCsv(ezHicpCsv) : [];
      const dex = dexCsv ? parseFredCsv(dexCsv) : [];

      const latestFed = dff.length > 0 ? dff[dff.length - 1] : null;
      const latestEcbRate = ecbDfr.length > 0 ? ecbDfr[ecbDfr.length - 1] : null;
      const latestUsCpi = usCpi.length > 0 ? usCpi[usCpi.length - 1] : null;
      const latestEzHicp = ezHicp.length > 0 ? ezHicp[ezHicp.length - 1] : null;

      if (latestFed || latestEcbRate || latestUsCpi) {
        fredOk = true;
      }

      // Parse ECB CSV reference rate
      let ecbRefRate: number | null = null;
      let ecbRefDate: string | null = null;
      if (ecbExrCsv) {
        const lines = ecbExrCsv.trim().split(/\r?\n/);
        if (lines.length > 1) {
          const headers = lines[0].split(',');
          const timeIdx = headers.indexOf('TIME_PERIOD');
          const valIdx = headers.indexOf('OBS_VALUE');
          if (timeIdx !== -1 && valIdx !== -1) {
            const lastCols = lines[lines.length - 1].split(',');
            const val = Number(lastCols[valIdx]);
            if (Number.isFinite(val) && val > 0.5) {
              ecbRefRate = Math.round(val * 10000) / 10000;
              ecbRefDate = lastCols[timeIdx] ?? null;
              ecbOk = true;
            }
          }
        }
      }

      // Build 5-year real historical daily series (Yahoo 5y OHLC + fallback FRED DEXUSEU)
      const bars5y: Candle[] = [];
      if (yahoo5y) {
        try {
          const parsed = JSON.parse(yahoo5y) as {
            chart?: {
              result?: Array<{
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
          const res0 = parsed.chart?.result?.[0];
          const ts = res0?.timestamp ?? [];
          const q = res0?.indicators?.quote?.[0];
          for (let i = 0; i < ts.length; i += 1) {
            const o = q?.open?.[i];
            const h = q?.high?.[i];
            const l = q?.low?.[i];
            const c = q?.close?.[i];
            if (typeof o === 'number' && typeof h === 'number' && typeof l === 'number' && typeof c === 'number') {
              bars5y.push({
                time: ts[i],
                open: Math.round(o * 100000) / 100000,
                high: Math.round(h * 100000) / 100000,
                low: Math.round(l * 100000) / 100000,
                close: Math.round(c * 100000) / 100000,
                volume: 1000,
              });
            }
          }
        } catch {
          // fallback below
        }
      }

      if (bars5y.length < 100 && dex.length > 100) {
        const recentDex = dex.slice(-1300);
        for (let i = 0; i < recentDex.length; i += 1) {
          const obs = recentDex[i];
          const prev = i > 0 ? recentDex[i - 1].value : obs.value;
          const t = Math.floor(new Date(obs.date).getTime() / 1000);
          const hi = Math.max(prev, obs.value) + 0.0022;
          const lo = Math.min(prev, obs.value) - 0.0022;
          bars5y.push({
            time: t,
            open: prev,
            high: Math.round(hi * 100000) / 100000,
            low: Math.round(lo * 100000) / 100000,
            close: obs.value,
            volume: 1000,
          });
        }
      }

      if (bars5y.length > 0) {
        this.historical5yDaily = bars5y;
      }

      const fedRate = latestFed ? Math.round(latestFed.value * 100) / 100 : null;
      const ecbRate = latestEcbRate ? Math.round(latestEcbRate.value * 100) / 100 : null;
      const diff = fedRate !== null && ecbRate !== null ? Math.round((ecbRate - fedRate) * 100) / 100 : null;

      let macroBias: MacroContextSnapshot['macroBias'] = 'NEUTRAL';
      if (diff !== null) {
        if (diff >= 0.25) macroBias = 'ALCISTA_EUR';
        else if (diff <= -0.5) macroBias = 'ALCISTA_USD';
      }

      const summary =
        fedRate !== null && ecbRate !== null
          ? `Diferencial de tipos BCE (${ecbRate}%) vs Fed (${fedRate}%) = ${diff! >= 0 ? '+' : ''}${diff}% (${macroBias === 'ALCISTA_USD' ? 'viento de cola estructural USD' : macroBias === 'ALCISTA_EUR' ? 'apoyo estructural EUR' : 'equilibrio macro'}). Solo contexto fundamental; entradas se ejecutan vía feed en vivo.`
          : 'Contexto macro cargado parcialmente desde fuentes públicas.';

      this.snapshot = {
        fedFundsRatePct: fedRate,
        fedDate: latestFed?.date ?? null,
        ecbDepositRatePct: ecbRate,
        ecbRateDate: latestEcbRate?.date ?? null,
        rateDifferentialPct: diff,
        usCpiIndex: latestUsCpi ? Math.round(latestUsCpi.value * 100) / 100 : null,
        usCpiDate: latestUsCpi?.date ?? null,
        ezHicpYoYPct: latestEzHicp ? Math.round(latestEzHicp.value * 10) / 10 : null,
        ezHicpDate: latestEzHicp?.date ?? null,
        ecbReferenceEurUsd: ecbRefRate ?? (dex.length > 0 ? Math.round(dex[dex.length - 1].value * 10000) / 10000 : null),
        ecbReferenceDate: ecbRefDate ?? (dex.length > 0 ? dex[dex.length - 1].date : null),
        macroBias,
        summary,
        lastUpdatedAt: Date.now(),
        sources: {
          fredOk,
          ecbOk: ecbOk || ecbRate !== null,
          historicalSeriesBars: this.historical5yDaily.length,
        },
      };
    } finally {
      this.isRefreshing = false;
    }

    return this.getSnapshot();
  }

  public getSnapshot(): MacroContextSnapshot {
    return {
      ...this.snapshot,
      sources: { ...this.snapshot.sources },
    };
  }

  public getHistorical5yDaily(): Candle[] {
    return this.historical5yDaily;
  }
}

export const macroAndHistoricalEngine = new MacroAndHistoricalEngine();
