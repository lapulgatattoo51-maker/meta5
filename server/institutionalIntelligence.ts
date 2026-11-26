import crypto from 'node:crypto';
import type {
  CentralBankStance,
  CotIntelligenceSnapshot,
  CotReportRow,
  CrossAssetCorrelationItem,
  CurrencyStrengthItem,
  EconomicEvent,
  EconomicSurpriseSummary,
  GlobalMacroIntelligence,
  PortfolioExposureCheck,
  ResearchNewsItem,
} from '../src/types/forex.ts';
import { quantDatabase } from './quantDatabase.ts';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

async function fetchWithTimeout(url: string, timeoutMs = 6000): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'FOREX-AI-QUANT-ENGINE/2.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function stripTagsAndEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeHttpUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}

function classifyMonetaryStance(text: string): 'HAWKISH' | 'DOVISH' | 'NEUTRAL' {
  const lower = text.toLowerCase();
  const hawkishHits = [
    'inflation remains elevated',
    'tightening',
    'rate hike',
    'higher for longer',
    'restrictive',
    'upside risks to inflation',
    'vigilant',
    'price stability',
  ].filter((k) => lower.includes(k)).length;
  const dovishHits = [
    'rate cut',
    'easing',
    'slowdown',
    'disinflation',
    'downside risks',
    'accommodation',
    'softening labor',
    'support growth',
  ].filter((k) => lower.includes(k)).length;
  if (hawkishHits > dovishHits) return 'HAWKISH';
  if (dovishHits > hawkishHits) return 'DOVISH';
  return 'NEUTRAL';
}

function parseRssItems(
  xml: string,
  institution: ResearchNewsItem['institution'],
  sourceName: string
): ResearchNewsItem[] {
  const items: ResearchNewsItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  itemMatches.slice(0, 6).forEach((rawItem, idx) => {
    const titleMatch = rawItem.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = rawItem.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch =
      rawItem.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i) ??
      rawItem.match(/<dc:date\b[^>]*>([\s\S]*?)<\/dc:date>/i);
    const descMatch = rawItem.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);

    const title = titleMatch ? stripTagsAndEntities(titleMatch[1]) : '';
    const link = linkMatch ? sanitizeHttpUrl(stripTagsAndEntities(linkMatch[1])) : '#';
    const pubRaw = dateMatch ? stripTagsAndEntities(dateMatch[1]) : '';
    const desc = descMatch ? stripTagsAndEntities(descMatch[1]).slice(0, 200) : '';
    if (!title) return;

    const parsedTs = Date.parse(pubRaw);
    const publishedUtc = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : new Date().toISOString();
    const combined = `${title} ${desc}`;
    const stance = classifyMonetaryStance(combined);
    const isHighRel =
      /monetary policy|interest rate|fomc|inflation|gdp|statement|press conference|decision|governing council|mpc/i.test(
        combined
      );
    const hash = crypto
      .createHash('sha256')
      .update(`${institution}|${publishedUtc}|${link}|${title}|${idx}`)
      .digest('hex')
      .slice(0, 14);

    items.push({
      id: `${institution}-${hash}`,
      institution,
      sourceName,
      sourceTier: 'FUENTE_PRIMARIA',
      title,
      publishedUtc,
      url: link,
      stance,
      relevanceEurUsd: institution === 'BOE' ? 'CONTEXTO' : isHighRel ? 'ALTA' : 'MEDIA',
      summary: desc || title,
    });
  });
  return items;
}

function pearsonCorrelation(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length);
  if (n < 12) return null;
  const xs = x.slice(-n);
  const ys = y.slice(-n);
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den <= 1e-12) return null;
  return round2(num / den);
}

function toDailyReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i += 1) {
    if (closes[i - 1] > 0) {
      out.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
  }
  return out;
}

function parseNumericPrint(val?: string): number | null {
  if (!val) return null;
  const cleaned = val.replace(/[%KMBT,\s]/gi, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

class InstitutionalIntelligenceEngine {
  private cotSnapshot: CotIntelligenceSnapshot = {
    available: false,
    source: 'CFTC Public Reporting API (Socrata 6dca-aqww)',
    contractName: 'EURO FX - CHICAGO MERCANTILE EXCHANGE (099741)',
    latest: null,
    history: [],
    positioningBias: 'NEUTRAL',
    disclaimer:
      'Datos semanales de futuros CME (CFTC COT). Muestran posicionamiento institucional agregado de la semana previa; no representan el libro spot OTC ni generan señales de entrada inmediata.',
    lastUpdatedAt: 0,
  };

  private globalMacro: GlobalMacroIntelligence = {
    us10yYieldPct: null,
    ez10yYieldPct: null,
    usEz10ySpreadPct: null,
    dxyPrice: null,
    dxyChange1dPct: null,
    correlations: [],
    currencyStrength: [],
    lastUpdatedAt: 0,
  };

  private researchItems: ResearchNewsItem[] = [];
  private centralBanks: CentralBankStance[] = [];
  private liveCalendarEvents: EconomicEvent[] = [];
  private surpriseSummary: EconomicSurpriseSummary = {
    usdPositiveSurprises: 0,
    usdNegativeSurprises: 0,
    eurPositiveSurprises: 0,
    eurNegativeSurprises: 0,
    netSurpriseBias: 'EQUILIBRADO',
    recentSurprises: [],
  };
  private lastResearchUpdatedAt = 0;
  private refreshing = false;

  public async refreshAll(fedRatePct: number | null = null, ecbRatePct: number | null = null): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;

    try {
      await Promise.all([
        this.refreshCftcCot(),
        this.refreshCrossAssetAndMacro(),
        this.refreshResearchAndCalendar(fedRatePct, ecbRatePct),
      ]);
    } finally {
      this.refreshing = false;
    }
  }

  private async refreshCftcCot(): Promise<void> {
    const raw = await fetchWithTimeout(
      'https://publicreporting.cftc.gov/resource/6dca-aqww.json?cftc_contract_market_code=099741&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=10',
      7000
    );
    if (!raw) return;

    try {
      const rows = JSON.parse(raw) as Array<Record<string, string>>;
      if (!Array.isArray(rows) || rows.length === 0) return;

      const parsed: CotReportRow[] = rows.map((r) => {
        const nonCommLong = Number(r.noncomm_positions_long_all ?? 0);
        const nonCommShort = Number(r.noncomm_positions_short_all ?? 0);
        const commLong = Number(r.comm_positions_long_all ?? 0);
        const commShort = Number(r.comm_positions_short_all ?? 0);
        const chgLong = Number(r.change_in_noncomm_long_all ?? 0);
        const chgShort = Number(r.change_in_noncomm_short_all ?? 0);

        return {
          reportDate: String(r.report_date_as_yyyy_mm_dd ?? '').slice(0, 10),
          openInterest: Number(r.open_interest_all ?? 0),
          nonCommLong,
          nonCommShort,
          nonCommNet: nonCommLong - nonCommShort,
          nonCommNetChange: chgLong - chgShort,
          commLong,
          commShort,
          commNet: commLong - commShort,
          pctOiNonCommLong: Number(r.pct_of_oi_noncomm_long_all ?? 0),
          pctOiNonCommShort: Number(r.pct_of_oi_noncomm_short_all ?? 0),
        };
      });

      const latest = parsed[0];
      const bias: CotIntelligenceSnapshot['positioningBias'] =
        latest.nonCommNet > 10_000
          ? 'LARGO_NETO_EUR'
          : latest.nonCommNet < -10_000
          ? 'CORTO_NETO_EUR'
          : 'NEUTRAL';

      this.cotSnapshot = {
        ...this.cotSnapshot,
        available: true,
        latest,
        history: parsed,
        positioningBias: bias,
        lastUpdatedAt: Date.now(),
      };

      quantDatabase.syncInstitutionalPositions(
        parsed.slice(0, 6).map((p) => ({
          report_date_utc: p.reportDate,
          contract: 'EURO_FX_099741',
          open_interest: p.openInterest,
          noncomm_net: p.nonCommNet,
          noncomm_net_change: p.nonCommNetChange,
          comm_net: p.commNet,
        }))
      );
    } catch {
      // keep previous snapshot
    }
  }

  private async fetchYahooCloses(symbol: string): Promise<number[]> {
    const encoded = encodeURIComponent(symbol);
    const raw = await fetchWithTimeout(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?interval=1d&range=3mo`,
      6500
    );
    if (!raw) return [];
    try {
      const json = JSON.parse(raw) as {
        chart?: { result?: Array<{ indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> };
      };
      const closes = json.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
      return closes.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    } catch {
      return [];
    }
  }

  private async fetchLatestFredValue(seriesId: string): Promise<number | null> {
    const csv = await fetchWithTimeout(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${seriesId}`, 6000);
    if (!csv) return null;
    const lines = csv.trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 1; i -= 1) {
      const parts = lines[i].split(',');
      if (parts.length >= 2) {
        const v = Number(parts[1].trim());
        if (Number.isFinite(v)) return round2(v);
      }
    }
    return null;
  }

  private async refreshCrossAssetAndMacro(): Promise<void> {
    const [eurUsd, dxy, gbpUsd, usdJpy, usdChf, gold, tnx, fredUs10y, fredEz10y] = await Promise.all([
      this.fetchYahooCloses('EURUSD=X'),
      this.fetchYahooCloses('DX-Y.NYB'),
      this.fetchYahooCloses('GBPUSD=X'),
      this.fetchYahooCloses('USDJPY=X'),
      this.fetchYahooCloses('USDCHF=X'),
      this.fetchYahooCloses('GC=F'),
      this.fetchYahooCloses('^TNX'),
      this.fetchLatestFredValue('DGS10'),
      this.fetchLatestFredValue('IRLTLT01EZM156N'),
    ]);

    const eurRet = toDailyReturns(eurUsd);
    const assets: Array<{ symbol: string; name: string; closes: number[]; expectedSign: -1 | 1 }> = [
      { symbol: 'DXY', name: 'Índice Dólar (ICE)', closes: dxy, expectedSign: -1 },
      { symbol: 'GBP/USD', name: 'Libra / Dólar', closes: gbpUsd, expectedSign: 1 },
      { symbol: 'USD/CHF', name: 'Dólar / Franco Suizo', closes: usdChf, expectedSign: -1 },
      { symbol: 'USD/JPY', name: 'Dólar / Yen Japonés', closes: usdJpy, expectedSign: -1 },
      { symbol: 'XAU/USD', name: 'Oro Spot / Futuros', closes: gold, expectedSign: 1 },
      { symbol: 'US10Y', name: 'Bono Tesoro EE.UU. 10Y', closes: tnx, expectedSign: -1 },
    ];

    const correlations: CrossAssetCorrelationItem[] = assets.map((asset) => {
      const r = toDailyReturns(asset.closes);
      const corr20d = pearsonCorrelation(eurRet.slice(-20), r.slice(-20));
      const corr60d = pearsonCorrelation(eurRet.slice(-60), r.slice(-60));
      const lastPrice = asset.closes.length > 0 ? round4(asset.closes[asset.closes.length - 1]) : null;
      const prevPrice = asset.closes.length > 1 ? asset.closes[asset.closes.length - 2] : null;
      const change1dPct =
        lastPrice !== null && prevPrice !== null && prevPrice > 0
          ? round2(((lastPrice - prevPrice) / prevPrice) * 100)
          : null;

      const regimeValid = corr20d !== null && Math.abs(corr20d) >= 0.45 && Math.sign(corr20d) === asset.expectedSign;
      let interpretation = 'Sin datos suficientes';
      if (corr20d !== null) {
        if (regimeValid) {
          interpretation = corr20d > 0 ? 'Correlación positiva vigente' : 'Correlación inversa vigente';
        } else if (Math.abs(corr20d) < 0.45) {
          interpretation = 'Correlación débil o desacoplada en 20D';
        } else {
          interpretation = 'Régimen invertido respecto a relación clásica';
        }
      }

      return {
        symbol: asset.symbol,
        name: asset.name,
        lastPrice,
        change1dPct,
        corr20d,
        corr60d,
        regimeValid,
        interpretation,
      };
    });

    const pctChange = (arr: number[], lookback: number): number => {
      if (arr.length <= lookback) return 0;
      const curr = arr[arr.length - 1];
      const prev = arr[arr.length - 1 - lookback];
      return prev > 0 ? round2(((curr - prev) / prev) * 100) : 0;
    };

    const eur1d = pctChange(eurUsd, 1);
    const eur5d = pctChange(eurUsd, 5);
    const gbp1d = pctChange(gbpUsd, 1);
    const gbp5d = pctChange(gbpUsd, 5);
    const jpy1d = -pctChange(usdJpy, 1);
    const jpy5d = -pctChange(usdJpy, 5);
    const chf1d = -pctChange(usdChf, 1);
    const chf5d = -pctChange(usdChf, 5);
    const usd1d = dxy.length > 1 ? pctChange(dxy, 1) : round2(-(eur1d + gbp1d - pctChange(usdJpy, 1)) / 3);
    const usd5d = dxy.length > 5 ? pctChange(dxy, 5) : round2(-(eur5d + gbp5d - pctChange(usdJpy, 5)) / 3);

    const toScore = (d1: number, d5: number) => Math.max(-100, Math.min(100, Math.round((d1 * 28 + d5 * 14))));
    const currencyStrengthList: CurrencyStrengthItem[] = [
      { currency: 'EUR', score: toScore(eur1d, eur5d), change1dPct: eur1d, change5dPct: eur5d },
      { currency: 'USD', score: toScore(usd1d, usd5d), change1dPct: usd1d, change5dPct: usd5d },
      { currency: 'GBP', score: toScore(gbp1d, gbp5d), change1dPct: gbp1d, change5dPct: gbp5d },
      { currency: 'JPY', score: toScore(jpy1d, jpy5d), change1dPct: jpy1d, change5dPct: jpy5d },
      { currency: 'CHF', score: toScore(chf1d, chf5d), change1dPct: chf1d, change5dPct: chf5d },
    ];
    const currencyStrength = currencyStrengthList.sort((a, b) => b.score - a.score);

    const us10yYieldPct =
      fredUs10y ?? (tnx.length > 0 ? round2(tnx[tnx.length - 1]) : this.globalMacro.us10yYieldPct);
    const ez10yYieldPct = fredEz10y ?? this.globalMacro.ez10yYieldPct;
    const usEz10ySpreadPct =
      us10yYieldPct !== null && ez10yYieldPct !== null ? round2(us10yYieldPct - ez10yYieldPct) : null;
    const dxyPrice = dxy.length > 0 ? round2(dxy[dxy.length - 1]) : null;
    const dxyChange1dPct = dxy.length > 1 ? pctChange(dxy, 1) : null;

    this.globalMacro = {
      us10yYieldPct,
      ez10yYieldPct,
      usEz10ySpreadPct,
      dxyPrice,
      dxyChange1dPct,
      correlations,
      currencyStrength,
      lastUpdatedAt: Date.now(),
    };
  }

  private async refreshResearchAndCalendar(fedRatePct: number | null, ecbRatePct: number | null): Promise<void> {
    const [fedXml, ecbXml, boeXml, ffJson] = await Promise.all([
      fetchWithTimeout('https://www.federalreserve.gov/feeds/press_all.xml', 6000),
      fetchWithTimeout('https://www.ecb.europa.eu/rss/press.html', 6000),
      fetchWithTimeout('https://www.bankofengland.co.uk/rss/news', 6000),
      fetchWithTimeout('https://nfs.faireconomy.media/ff_calendar_thisweek.json', 6000),
    ]);

    const fedItems = fedXml ? parseRssItems(fedXml, 'FED', 'Federal Reserve') : [];
    const ecbItems = ecbXml ? parseRssItems(ecbXml, 'BCE', 'Banco Central Europeo') : [];
    const boeItems = boeXml ? parseRssItems(boeXml, 'BOE', 'Bank of England') : [];

    // Deduplicate by title
    const seen = new Set<string>();
    const mergedNews: ResearchNewsItem[] = [];
    for (const item of [...fedItems, ...ecbItems, ...boeItems]) {
      const key = item.title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      mergedNews.push(item);
    }
    mergedNews.sort((a, b) => Date.parse(b.publishedUtc) - Date.parse(a.publishedUtc));
    if (mergedNews.length > 0) {
      this.researchItems = mergedNews.slice(0, 15);
      quantDatabase.syncNewsMirror(
        this.researchItems.map((n) => ({
          id: n.id,
          published_utc: n.publishedUtc,
          institution: n.institution,
          source_tier: n.sourceTier,
          stance: n.stance,
          relevance: n.relevanceEurUsd,
          title: n.title,
        }))
      );
    }

    const latestFed = fedItems[0];
    const latestEcb = ecbItems[0];
    const latestBoe = boeItems[0];

    this.centralBanks = [
      {
        bank: 'Reserva Federal (Fed)',
        policyRatePct: fedRatePct,
        stance: latestFed?.stance ?? 'NEUTRAL',
        latestTitle: latestFed?.title ?? 'Sin comunicado reciente sincronizado.',
        latestDateUtc: latestFed?.publishedUtc ?? new Date().toISOString(),
        implicationEurUsd:
          latestFed?.stance === 'HAWKISH'
            ? 'Tono restrictivo USD tiende a presionar EUR/USD a la baja.'
            : latestFed?.stance === 'DOVISH'
            ? 'Tono flexible USD tiende a dar soporte al EUR/USD.'
            : 'Comunicación monetaria neutral; vigilar próximas actas FOMC.',
      },
      {
        bank: 'Banco Central Europeo (BCE)',
        policyRatePct: ecbRatePct,
        stance: latestEcb?.stance ?? 'NEUTRAL',
        latestTitle: latestEcb?.title ?? 'Sin comunicado reciente sincronizado.',
        latestDateUtc: latestEcb?.publishedUtc ?? new Date().toISOString(),
        implicationEurUsd:
          latestEcb?.stance === 'HAWKISH'
            ? 'Tono firme BCE tiende a fortalecer el Euro.'
            : latestEcb?.stance === 'DOVISH'
            ? 'Tono acomodaticio BCE tiende a debilitar el Euro.'
            : 'Postura dependiente de datos de inflación HICP y salarios.',
      },
      {
        bank: 'Banco de Inglaterra (BoE)',
        policyRatePct: null,
        stance: latestBoe?.stance ?? 'NEUTRAL',
        latestTitle: latestBoe?.title ?? 'Sin comunicado reciente sincronizado.',
        latestDateUtc: latestBoe?.publishedUtc ?? new Date().toISOString(),
        implicationEurUsd: 'Contexto europeo cruzado vía EUR/GBP y apetito global de tasas.',
      },
    ];

    // Real weekly USD / EUR Economic Calendar + Economic Surprise Index
    if (ffJson) {
      try {
        const rawCal = JSON.parse(ffJson) as Array<{
          title?: string;
          country?: string;
          date?: string;
          impact?: string;
          forecast?: string;
          previous?: string;
          actual?: string;
        }>;
        const now = Date.now();
        const filtered = rawCal
          .filter((e) => e.country === 'USD' || e.country === 'EUR')
          .map((e, idx): EconomicEvent | null => {
            const ts = Date.parse(e.date ?? '');
            if (!Number.isFinite(ts)) return null;
            const impact: EconomicEvent['impact'] =
              e.impact === 'High' ? 'ALTO' : e.impact === 'Medium' ? 'MEDIO' : 'BAJO';
            const minutesAway = Math.round((ts - now) / 60000);
            return {
              id: `FF-${e.country}-${idx}-${ts}`,
              time: ts,
              currency: e.country === 'EUR' ? 'EUR' : 'USD',
              title: e.title ?? 'Publicación Macro',
              impact,
              forecast: e.forecast?.trim() || '—',
              previous: e.previous?.trim() || '—',
              actual: e.actual?.trim() || undefined,
              minutesAway,
              blocksTrading: false,
            };
          })
          .filter((x): x is EconomicEvent => x !== null);

        if (filtered.length > 0) {
          this.liveCalendarEvents = filtered;
        }

        // Compute Economic Surprise Index from released prints (actual vs forecast)
        let usdPos = 0;
        let usdNeg = 0;
        let eurPos = 0;
        let eurNeg = 0;
        const recentSurprises: EconomicSurpriseSummary['recentSurprises'] = [];

        for (const ev of filtered) {
          if (!ev.actual || ev.forecast === '—') continue;
          const actNum = parseNumericPrint(ev.actual);
          const fcstNum = parseNumericPrint(ev.forecast);
          if (actNum === null || fcstNum === null) continue;
          const isUnemployment = /unemployment|claims/i.test(ev.title);
          const diff = actNum - fcstNum;
          let surpriseDirection: 'POSITIVA' | 'NEGATIVA' | 'EN_LINEA' = 'EN_LINEA';
          if (Math.abs(diff) > 1e-6) {
            const good = isUnemployment ? diff < 0 : diff > 0;
            surpriseDirection = good ? 'POSITIVA' : 'NEGATIVA';
            if (ev.currency === 'USD') {
              if (good) usdPos += 1;
              else usdNeg += 1;
            } else {
              if (good) eurPos += 1;
              else eurNeg += 1;
            }
          }
          recentSurprises.push({
            currency: ev.currency,
            title: ev.title,
            actual: ev.actual,
            forecast: ev.forecast,
            previous: ev.previous,
            surpriseDirection,
          });
        }

        const eurScore = eurPos - eurNeg;
        const usdScore = usdPos - usdNeg;
        const netSurpriseBias: EconomicSurpriseSummary['netSurpriseBias'] =
          eurScore - usdScore >= 1
            ? 'FAVORECE_EUR'
            : usdScore - eurScore >= 1
            ? 'FAVORECE_USD'
            : 'EQUILIBRADO';

        this.surpriseSummary = {
          usdPositiveSurprises: usdPos,
          usdNegativeSurprises: usdNeg,
          eurPositiveSurprises: eurPos,
          eurNegativeSurprises: eurNeg,
          netSurpriseBias,
          recentSurprises: recentSurprises.slice(0, 8),
        };
      } catch {
        // retain prior calendar
      }
    }

    this.lastResearchUpdatedAt = Date.now();
  }

  public evaluatePortfolioExposure(
    positions: Array<{ symbol: string; direction: 'BUY' | 'SELL'; lots: number }>
  ): PortfolioExposureCheck {
    // Convert each pair's directional leg into net USD exposure (+ = Long USD, - = Short USD)
    let netUsdLots = 0;
    for (const pos of positions) {
      const sym = pos.symbol.toUpperCase().replace('/', '');
      const lots = Math.max(0, Math.min(50, pos.lots));
      if (sym.startsWith('USD')) {
        netUsdLots += pos.direction === 'BUY' ? lots : -lots;
      } else if (sym.endsWith('USD')) {
        netUsdLots += pos.direction === 'BUY' ? -lots : lots;
      }
    }
    const absUsd = Math.abs(round2(netUsdLots));
    const concentrationLevel: PortfolioExposureCheck['concentrationLevel'] =
      absUsd >= 0.15 ? 'ALTA_CONCENTRACION' : absUsd >= 0.05 ? 'MODERADA' : 'BAJA';

    const warning =
      positions.length > 1 && absUsd >= 0.1
        ? `Exposición neta acumulada al USD de ${absUsd} lotes equivalentes (${netUsdLots > 0 ? 'Largo USD' : 'Corto USD'}). Evite sumar pares altamente correlacionados como un riesgo independiente.`
        : null;

    return {
      positions,
      netUsdEquivalentLots: round2(netUsdLots),
      concentrationLevel,
      warning,
    };
  }

  public getLiveCalendarRaw(): EconomicEvent[] {
    return this.liveCalendarEvents.map((e) => ({ ...e }));
  }

  public getCotSnapshot(): CotIntelligenceSnapshot {
    return {
      ...this.cotSnapshot,
      latest: this.cotSnapshot.latest ? { ...this.cotSnapshot.latest } : null,
      history: this.cotSnapshot.history.map((r) => ({ ...r })),
    };
  }

  public getGlobalMacro(): GlobalMacroIntelligence {
    return {
      ...this.globalMacro,
      correlations: this.globalMacro.correlations.map((c) => ({ ...c })),
      currencyStrength: this.globalMacro.currencyStrength.map((c) => ({ ...c })),
    };
  }

  public getResearchPayload(): {
    items: ResearchNewsItem[];
    centralBanks: CentralBankStance[];
    surpriseSummary: EconomicSurpriseSummary;
    lastUpdatedAt: number;
  } {
    return {
      items: this.researchItems.map((i) => ({ ...i })),
      centralBanks: this.centralBanks.map((b) => ({ ...b })),
      surpriseSummary: {
        ...this.surpriseSummary,
        recentSurprises: this.surpriseSummary.recentSurprises.map((r) => ({ ...r })),
      },
      lastUpdatedAt: this.lastResearchUpdatedAt,
    };
  }
}

export const institutionalIntelligence = new InstitutionalIntelligenceEngine();
