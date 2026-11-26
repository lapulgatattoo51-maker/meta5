import type {
  ExecutionQualitySnapshot,
  InstitutionalLiquiditySummary,
  MicrostructureSnapshot,
  TechnicalSnapshot,
} from '../src/types/forex.ts';

interface TickSample {
  ts: number;
  bid: number;
  ask: number;
  mid: number;
  spreadPips: number;
  source: string;
}

interface HourlySpreadBucket {
  sumSpread: number;
  count: number;
}

interface ExecutionRecord {
  id: string;
  utcTime: string;
  direction: 'BUY' | 'SELL';
  requestedPrice: number;
  executedPrice: number;
  slippagePips: number;
  spreadPips: number;
  latencyMs: number;
  status: 'OK' | 'RECHAZADA' | 'DUPLICADA_BLOQUEADA';
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

class MicrostructureEngine {
  private ticks: TickSample[] = [];
  private hourlyBuckets = new Map<number, HourlySpreadBucket>();
  private executions: ExecutionRecord[] = [];
  private rejectedCount = 0;
  private duplicateBlocksCount = 0;

  public recordTick(bid: number, ask: number, spreadPips: number, source: string, ts = Date.now()): void {
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0) return;
    const mid = (bid + ask) / 2;
    this.ticks.push({ ts, bid, ask, mid, spreadPips, source });
    if (this.ticks.length > 360) {
      this.ticks.shift();
    }

    const utcHour = new Date(ts).getUTCHours();
    const bucket = this.hourlyBuckets.get(utcHour) ?? { sumSpread: 0, count: 0 };
    bucket.sumSpread += spreadPips;
    bucket.count += 1;
    this.hourlyBuckets.set(utcHour, bucket);
  }

  public recordExecution(entry: Omit<ExecutionRecord, 'id' | 'utcTime'>): void {
    if (entry.status === 'RECHAZADA') this.rejectedCount += 1;
    if (entry.status === 'DUPLICADA_BLOQUEADA') this.duplicateBlocksCount += 1;
    this.executions.unshift({
      ...entry,
      id: `EX-${Date.now().toString(36).toUpperCase()}`,
      utcTime: new Date().toISOString().slice(11, 19) + 'Z',
    });
    if (this.executions.length > 30) {
      this.executions.length = 30;
    }
  }

  public getMicrostructureSnapshot(currentSpreadPips: number): MicrostructureSnapshot {
    const now = Date.now();
    const recent5m = this.ticks.filter((t) => now - t.ts <= 300_000);
    const windowTicks = recent5m.length >= 4 ? recent5m : this.ticks.slice(-60);

    if (windowTicks.length < 2) {
      return {
        ticksSampled: this.ticks.length,
        tickRatePerMin: 0,
        avgInterTickMs: 1500,
        currentSpreadPips: round2(currentSpreadPips),
        avgSpread5mPips: round2(currentSpreadPips),
        p95SpreadPips: round2(currentSpreadPips),
        spreadZScore: 0,
        bidAskImbalancePct: 0,
        uptickRatioPct: 50,
        intraminuteVolPips: 0,
        executionVerdict: currentSpreadPips <= 1.5 ? 'NORMAL' : 'DESFAVORABLE',
        executionVerdictReason: 'Recopilando ventana inicial de ticks en vivo.',
        hourlySpreadProfile: [],
      };
    }

    const spanMs = Math.max(1500, windowTicks[windowTicks.length - 1].ts - windowTicks[0].ts);
    const tickRatePerMin = round2(((windowTicks.length - 1) / spanMs) * 60_000);
    const avgInterTickMs = Math.round(spanMs / Math.max(1, windowTicks.length - 1));

    const spreads = windowTicks.map((t) => t.spreadPips);
    const avgSpread = spreads.reduce((a, b) => a + b, 0) / spreads.length;
    const sortedSpreads = [...spreads].sort((a, b) => a - b);
    const p95Spread = sortedSpreads[Math.min(sortedSpreads.length - 1, Math.floor(sortedSpreads.length * 0.95))];
    const variance = spreads.reduce((acc, s) => acc + (s - avgSpread) ** 2, 0) / Math.max(1, spreads.length);
    const stdSpread = Math.sqrt(variance);
    const spreadZScore = stdSpread > 0.03 ? round2((currentSpreadPips - avgSpread) / stdSpread) : 0;

    let upticks = 0;
    let downticks = 0;
    let absMidDiffSum = 0;
    for (let i = 1; i < windowTicks.length; i += 1) {
      const dm = windowTicks[i].mid - windowTicks[i - 1].mid;
      if (dm > 0.000001) upticks += 1;
      else if (dm < -0.000001) downticks += 1;
      absMidDiffSum += Math.abs(dm) / 0.0001;
    }
    const activeMoves = Math.max(1, upticks + downticks);
    const uptickRatioPct = round2((upticks / activeMoves) * 100);
    const bidAskImbalancePct = round2(((upticks - downticks) / activeMoves) * 100);

    // Intraminute realized range in pips
    const last1m = windowTicks.filter((t) => now - t.ts <= 60_000);
    let intraminuteVolPips = 0;
    if (last1m.length >= 2) {
      const hi = Math.max(...last1m.map((t) => t.mid));
      const lo = Math.min(...last1m.map((t) => t.mid));
      intraminuteVolPips = round2((hi - lo) / 0.0001);
    } else {
      intraminuteVolPips = round2(absMidDiffSum / Math.max(1, windowTicks.length - 1));
    }

    let executionVerdict: MicrostructureSnapshot['executionVerdict'] = 'NORMAL';
    let executionVerdictReason = 'Condiciones normales de spread y llegada de ticks.';
    if (currentSpreadPips > 1.8 || spreadZScore > 2.8 || intraminuteVolPips > 12) {
      executionVerdict = 'DESFAVORABLE';
      executionVerdictReason =
        currentSpreadPips > 1.8
          ? `Spread elevado (${round2(currentSpreadPips)}p > 1.8p) erosiona micro-recorridos.`
          : spreadZScore > 2.8
          ? `Expansión súbita de spread (Z=${spreadZScore}) — liquidez reducida.`
          : `Volatilidad intraminuto extrema (${intraminuteVolPips}p/min) aumenta riesgo de slippage.`;
    } else if (currentSpreadPips <= 0.9 && spreadZScore <= 1.2 && tickRatePerMin >= 20) {
      executionVerdict = 'OPTIMA';
      executionVerdictReason = `Spread institucional ajustado (${round2(currentSpreadPips)}p) y flujo continuo (${tickRatePerMin} ticks/min).`;
    }

    const hourlySpreadProfile = Array.from(this.hourlyBuckets.entries())
      .map(([utcHour, b]) => ({
        utcHour,
        avgSpreadPips: round2(b.sumSpread / Math.max(1, b.count)),
        samples: b.count,
      }))
      .sort((a, b) => a.utcHour - b.utcHour);

    return {
      ticksSampled: this.ticks.length,
      tickRatePerMin,
      avgInterTickMs,
      currentSpreadPips: round2(currentSpreadPips),
      avgSpread5mPips: round2(avgSpread),
      p95SpreadPips: round2(p95Spread),
      spreadZScore,
      bidAskImbalancePct,
      uptickRatioPct,
      intraminuteVolPips,
      executionVerdict,
      executionVerdictReason,
      hourlySpreadProfile,
    };
  }

  public getInstitutionalLiquiditySummary(
    m15Tech: TechnicalSnapshot | undefined,
    currentSpreadPips: number
  ): InstitutionalLiquiditySummary {
    const pools = (m15Tech?.liquidityZones ?? []).map((lz) => ({
      type: lz.type,
      price: lz.price,
      swept: lz.swept,
      label: lz.label,
    }));
    const sweptZonesCount = pools.filter((p) => p.swept).length;
    const atrPips = Math.max(2, m15Tech?.atr14Pips ?? 8);
    const spreadToAtrPct = round2((currentSpreadPips / atrPips) * 100);

    return {
      sweptZonesCount,
      activeLiquidityPools: pools,
      spreadToAtrPct,
      otcNotice:
        'EUR/USD Spot es un mercado OTC descentralizado: las zonas BSL/SSL y el flujo Bid/Ask reflejan estructura observable y ticks del proveedor, nunca un libro de órdenes global inventado.',
    };
  }

  public getExecutionQuality(defaultLatencyMs: number): ExecutionQualitySnapshot {
    const okFills = this.executions.filter((e) => e.status === 'OK');
    const avgLatencyMs =
      okFills.length > 0
        ? Math.round(okFills.reduce((a, b) => a + b.latencyMs, 0) / okFills.length)
        : Math.max(12, defaultLatencyMs || 24);
    const avgSlippagePips =
      okFills.length > 0
        ? round2(okFills.reduce((a, b) => a + Math.abs(b.slippagePips), 0) / okFills.length)
        : 0.15;

    const penalty =
      avgSlippagePips * 15 +
      Math.max(0, avgLatencyMs - 40) * 0.15 +
      this.rejectedCount * 6 +
      this.duplicateBlocksCount * 2;
    const executionScore = Math.max(20, Math.min(100, Math.round(100 - penalty)));

    return {
      executionScore,
      avgLatencyMs,
      avgSlippagePips,
      rejectedOrdersCount: this.rejectedCount,
      duplicateBlocksCount: this.duplicateBlocksCount,
      recentExecutions: this.executions.slice(0, 12),
    };
  }
}

export const microstructureEngine = new MicrostructureEngine();
