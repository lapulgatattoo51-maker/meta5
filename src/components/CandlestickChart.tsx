import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AutoTradeRecord, Candle, SignalCandidate, TechnicalSnapshot, Timeframe } from '../types/forex';

export interface ChartOverlayLayout {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  plotW: number;
  plotH: number;
  minP: number;
  maxP: number;
  barStep: number;
  minTimeMs: number;
  maxTimeMs: number;
  priceToY: (price: number) => number;
  timeToX: (tsMs: number) => number;
}

interface CandlestickChartProps {
  candles: Candle[];
  technical: TechnicalSnapshot;
  signal: SignalCandidate;
  autoTrades?: AutoTradeRecord[];
  focusedTradeId?: string | null;
  showTradesOnChart?: boolean;
  showOrderBlocks: boolean;
  showFvg: boolean;
  showLiquidity: boolean;
  showEmas: boolean;
  isDark: boolean;
  selectedTimeframe?: Timeframe;
  renderTradesOverlay?: (layout: ChartOverlayLayout) => React.ReactNode;
}

function computeEmaSeries(candles: Candle[], period: number): number[] {
  if (candles.length === 0) return [];
  const k = 2 / (period + 1);
  const out = [candles[0].close];
  for (let i = 1; i < candles.length; i += 1) {
    out.push(candles[i].close * k + out[i - 1] * (1 - k));
  }
  return out;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  technical,
  signal,
  autoTrades = [],
  focusedTradeId = null,
  showTradesOnChart = true,
  showOrderBlocks,
  showFvg,
  showLiquidity,
  showEmas,
  isDark,
  selectedTimeframe = 'M5',
  renderTradesOverlay,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [dims, setDims] = useState({ width: 820, height: 400 });
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const candleCountdown = useMemo(() => {
    const tfSecondsMap: Record<Timeframe, number> = {
      M1: 60,
      M5: 300,
      M15: 900,
      M30: 1800,
      H1: 3600,
      H4: 14400,
      D1: 86400,
    };
    const tfSec = tfSecondsMap[selectedTimeframe] ?? 300;
    const rem = tfSec - (nowSec % tfSec);
    if (tfSec >= 3600) {
      const h = Math.floor(rem / 3600);
      const m = Math.floor((rem % 3600) / 60);
      const s = rem % 60;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    const m = Math.floor(rem / 60);
    const s = rem % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }, [nowSec, selectedTimeframe]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(300, Math.floor(entry.contentRect.width));
        const h = w < 640 ? 310 : 410;
        setDims({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleCandles = useMemo(() => candles.slice(-76), [candles]);

  const highlightedTrade = useMemo(() => {
    if (!showTradesOnChart) return undefined;
    const openAutoTrade = autoTrades.find((t) => t.status === 'ABIERTA');
    return (
      autoTrades.find((t) => t.id === focusedTradeId) ??
      openAutoTrade ??
      autoTrades[0]
    );
  }, [autoTrades, focusedTradeId, showTradesOnChart]);

  const chartLayout = useMemo<ChartOverlayLayout | null>(() => {
    if (visibleCandles.length === 0) return null;
    const padLeft = 12;
    const padRight = 72;
    const padTop = 18;
    const padBottom = 28;
    const plotW = dims.width - padLeft - padRight;
    const plotH = dims.height - padTop - padBottom;

    let minP = Math.min(...visibleCandles.map((c) => c.low));
    let maxP = Math.max(...visibleCandles.map((c) => c.high));

    if (signal.direction !== 'ABSTENERSE') {
      minP = Math.min(minP, signal.entry);
      maxP = Math.max(maxP, signal.entry);
    }

    if (highlightedTrade) {
      minP = Math.min(
        minP,
        highlightedTrade.entryPrice,
        highlightedTrade.exitPrice ?? highlightedTrade.entryPrice
      );
      maxP = Math.max(
        maxP,
        highlightedTrade.entryPrice,
        highlightedTrade.exitPrice ?? highlightedTrade.entryPrice
      );
    }

    const span = Math.max(0.0008, maxP - minP);
    minP -= span * 0.08;
    maxP += span * 0.08;

    const barStep = plotW / visibleCandles.length;
    const barDurSec =
      visibleCandles.length >= 2
        ? Math.max(60, visibleCandles[visibleCandles.length - 1].time - visibleCandles[visibleCandles.length - 2].time)
        : 900;
    const minTimeMs = visibleCandles[0].time * 1000 - barDurSec * 1000;
    const maxTimeMs = visibleCandles[visibleCandles.length - 1].time * 1000 + barDurSec * 1000;

    const priceToY = (p: number) => padTop + ((maxP - p) / (maxP - minP)) * plotH;
    const timeToX = (tsMs: number) => {
      if (tsMs >= visibleCandles[visibleCandles.length - 1].time * 1000) {
        return padLeft + (visibleCandles.length - 1) * barStep + barStep / 2;
      }
      if (tsMs <= visibleCandles[0].time * 1000) {
        return padLeft + barStep / 2;
      }
      let bestIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < visibleCandles.length; i += 1) {
        const diff = Math.abs(visibleCandles[i].time * 1000 - tsMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      return padLeft + bestIdx * barStep + barStep / 2;
    };

    return {
      width: dims.width,
      height: dims.height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      minP,
      maxP,
      barStep,
      minTimeMs,
      maxTimeMs,
      priceToY,
      timeToX,
    };
  }, [visibleCandles, dims, signal, highlightedTrade]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || visibleCandles.length === 0 || !chartLayout) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = dims.width * dpr;
    canvas.height = dims.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { padLeft, padRight, padTop, padBottom, plotW, minP, maxP, barStep, priceToY } = chartLayout;

    // Background
    ctx.fillStyle = isDark ? '#0E1623' : '#FFFFFF';
    ctx.fillRect(0, 0, dims.width, dims.height);

    // Subtle horizontal grid
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.06)';
    ctx.lineWidth = 1;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = isDark ? '#64748B' : '#64748B';

    const gridSteps = 5;
    for (let i = 0; i <= gridSteps; i += 1) {
      const p = minP + ((maxP - minP) * i) / gridSteps;
      const y = Math.round(priceToY(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(dims.width - padRight, y);
      ctx.stroke();
      ctx.fillText(p.toFixed(5), dims.width - padRight + 6, y + 4);
    }

    const candleW = Math.max(3, Math.min(10, barStep * 0.65));

    // Order Blocks overlay
    if (showOrderBlocks) {
      for (const ob of technical.orderBlocks) {
        const yTop = priceToY(ob.high);
        const yBot = priceToY(ob.low);
        const h = Math.max(4, yBot - yTop);
        ctx.fillStyle =
          ob.type === 'bullish'
            ? isDark ? 'rgba(16, 185, 129, 0.12)' : 'rgba(16, 185, 129, 0.14)'
            : isDark ? 'rgba(239, 68, 68, 0.12)' : 'rgba(239, 68, 68, 0.14)';
        ctx.fillRect(padLeft, yTop, plotW, h);
        ctx.strokeStyle = ob.type === 'bullish' ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)';
        ctx.strokeRect(padLeft, yTop, plotW, h);
      }
    }

    // Fair Value Gaps overlay
    if (showFvg) {
      for (const fvg of technical.fvgs) {
        if (fvg.filled) continue;
        const yTop = priceToY(fvg.top);
        const yBot = priceToY(fvg.bottom);
        const h = Math.max(3, yBot - yTop);
        ctx.fillStyle =
          fvg.type === 'bullish'
            ? 'rgba(56, 189, 248, 0.14)'
            : 'rgba(245, 158, 11, 0.14)';
        ctx.fillRect(padLeft + plotW * 0.35, yTop, plotW * 0.65, h);
      }
    }

    // Supports, Resistances & Liquidity Zones
    if (showLiquidity) {
      ctx.setLineDash([4, 4]);
      for (const s of technical.supports) {
        const y = priceToY(s);
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(dims.width - padRight, y);
        ctx.stroke();
      }
      for (const r of technical.resistances) {
        const y = priceToY(r);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.5)';
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(dims.width - padRight, y);
        ctx.stroke();
      }
      for (const lz of technical.liquidityZones) {
        const y = priceToY(lz.price);
        ctx.strokeStyle = lz.type === 'BSL' ? 'rgba(245, 158, 11, 0.65)' : 'rgba(56, 189, 248, 0.65)';
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(dims.width - padRight, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // EMAs
    if (showEmas) {
      const allEma20 = computeEmaSeries(candles, 20).slice(-visibleCandles.length);
      const allEma50 = computeEmaSeries(candles, 50).slice(-visibleCandles.length);

      const drawLine = (series: number[], color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        series.forEach((val, idx) => {
          const x = padLeft + idx * barStep + barStep / 2;
          const y = priceToY(val);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      drawLine(allEma20, '#38BDF8');
      drawLine(allEma50, '#F59E0B');
    }

    // Candlesticks
    visibleCandles.forEach((c, idx) => {
      const xCenter = padLeft + idx * barStep + barStep / 2;
      const isBull = c.close >= c.open;
      const color = isBull ? '#10B981' : '#EF4444';

      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(xCenter, yHigh);
      ctx.lineTo(xCenter, yLow);
      ctx.stroke();

      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.8, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(xCenter - candleW / 2, bodyTop, candleW, bodyH);
    });

    // Autonomous & Causal Historical Trade Markers (fallback canvas rendering when TerminalView doesn't supply custom SVG/DOM markers)
    if (!renderTradesOverlay && showTradesOnChart && autoTrades.length > 0 && visibleCandles.length >= 2) {
      const barDurSec = Math.max(
        60,
        visibleCandles[visibleCandles.length - 1].time - visibleCandles[visibleCandles.length - 2].time
      );
      const minTimeMs = visibleCandles[0].time * 1000 - barDurSec * 1000;
      const maxTimeMs = visibleCandles[visibleCandles.length - 1].time * 1000 + barDurSec * 1000;

      const findClosestBarIdx = (tsMs: number): number => {
        if (tsMs >= visibleCandles[visibleCandles.length - 1].time * 1000) {
          return visibleCandles.length - 1;
        }
        let bestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < visibleCandles.length; i += 1) {
          const diff = Math.abs(visibleCandles[i].time * 1000 - tsMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
        return bestIdx;
      };

      const visibleTrades = autoTrades
        .filter((t) => t.origin === 'EN_VIVO' || t.status === 'ABIERTA' || t.openedAt >= minTimeMs)
        .slice(0, 20);

      for (const trade of visibleTrades) {
        const isHighlighted = highlightedTrade?.id === trade.id;
        const entryIdx =
          trade.openedAt < minTimeMs
            ? 0
            : findClosestBarIdx(Math.min(trade.openedAt, maxTimeMs));
        const xEntry = padLeft + entryIdx * barStep + barStep / 2;
        const yEntry = Math.max(padTop + 12, Math.min(dims.height - padBottom - 12, priceToY(trade.entryPrice)));

        const exitIdx =
          trade.status !== 'ABIERTA' && trade.closedAt
            ? Math.max(entryIdx, findClosestBarIdx(Math.min(trade.closedAt, maxTimeMs)))
            : visibleCandles.length - 1;

        // Path & outcome for closed trades
        if (trade.status !== 'ABIERTA' && trade.closedAt && trade.exitPrice !== undefined) {
          const xExit = padLeft + exitIdx * barStep + barStep / 2;
          const yExit = Math.max(padTop + 10, Math.min(dims.height - padBottom - 10, priceToY(trade.exitPrice)));
          const outcomeColor = trade.status === 'GANADA' ? '#10B981' : '#EF4444';

          ctx.save();
          ctx.strokeStyle = outcomeColor;
          ctx.lineWidth = 1.6;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(xEntry, yEntry);
          ctx.lineTo(xExit, yExit);
          ctx.stroke();
          ctx.restore();

          // Exit node
          ctx.fillStyle = outcomeColor;
          ctx.beginPath();
          ctx.arc(xExit, yExit, 3.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = isDark ? '#0E1623' : '#FFFFFF';
          ctx.lineWidth = 1.2;
          ctx.stroke();

          // Compact PnL pips label at exit
          const pipText = `${trade.pnlPips >= 0 ? '+' : ''}${trade.pnlPips.toFixed(1)}p`;
          ctx.font = 'bold 10px "JetBrains Mono", monospace';
          const textW = ctx.measureText(pipText).width + 8;
          const labelX = Math.min(dims.width - padRight - textW - 2, Math.max(padLeft + 2, xExit - textW / 2));
          const labelY = trade.direction === 'BUY'
            ? trade.status === 'GANADA' ? Math.max(padTop + 2, yExit - 20) : Math.min(dims.height - padBottom - 16, yExit + 7)
            : trade.status === 'GANADA' ? Math.min(dims.height - padBottom - 16, yExit + 7) : Math.max(padTop + 2, yExit - 20);

          ctx.fillStyle = isDark ? 'rgba(11, 17, 26, 0.9)' : 'rgba(255, 255, 255, 0.92)';
          ctx.fillRect(labelX, labelY, textW, 14);
          ctx.strokeStyle = outcomeColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(labelX, labelY, textW, 14);
          ctx.fillStyle = outcomeColor;
          ctx.fillText(pipText, labelX + 4, labelY + 10.5);
        }

        // Entry arrow triangle + crisp BUY/SELL badge
        const isBuy = trade.direction === 'BUY';
        const entryColor = isBuy ? '#10B981' : '#EF4444';
        ctx.fillStyle = entryColor;
        ctx.strokeStyle = isDark ? '#0E1623' : '#FFFFFF';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        if (isBuy) {
          ctx.moveTo(xEntry, yEntry + 2);
          ctx.lineTo(xEntry - 6, yEntry + 13);
          ctx.lineTo(xEntry + 6, yEntry + 13);
        } else {
          ctx.moveTo(xEntry, yEntry - 2);
          ctx.lineTo(xEntry - 6, yEntry - 13);
          ctx.lineTo(xEntry + 6, yEntry - 13);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Compact BUY/SELL direction tag near arrow
        const dirTag = isBuy ? 'BUY' : 'SELL';
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        const tagW = ctx.measureText(dirTag).width + 6;
        const tagX = Math.min(dims.width - padRight - tagW - 2, Math.max(padLeft + 2, xEntry - tagW / 2));
        const tagY = isBuy
          ? Math.min(dims.height - padBottom - 14, yEntry + 15)
          : Math.max(padTop + 2, yEntry - 28);
        ctx.fillStyle = entryColor;
        ctx.fillRect(tagX, tagY, tagW, 12);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(dirTag, tagX + 3, tagY + 9);

        // Active ring for live open or highlighted trade
        if (trade.status === 'ABIERTA' || isHighlighted) {
          ctx.strokeStyle = trade.status === 'ABIERTA' ? '#0EA5E9' : '#F59E0B';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(xEntry, yEntry, 8.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // Active Signal & Highlighted Auto-Trade Price Levels (Entry, SL/Trailing, TP1)
    const drawPriceTag = (price: number, label: string, color: string, dashed = false) => {
      const y = priceToY(price);
      if (y < padTop || y > dims.height - padBottom) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      if (dashed) ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(dims.width - padRight, y);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = color;
      ctx.fillRect(dims.width - padRight + 2, y - 9, padRight - 4, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(label, dims.width - padRight + 6, y + 3);
    };

    if (!renderTradesOverlay && highlightedTrade) {
      drawPriceTag(
        highlightedTrade.entryPrice,
        `${highlightedTrade.origin === 'EN_VIVO' ? 'AUTO ' : ''}${highlightedTrade.direction}`,
        '#0284C7',
        false
      );
      if (highlightedTrade.status !== 'ABIERTA' && highlightedTrade.exitPrice !== undefined) {
        drawPriceTag(
          highlightedTrade.exitPrice,
          'SALIDA',
          highlightedTrade.status === 'GANADA' ? '#10B981' : '#EF4444',
          true
        );
      }
    }

    if (signal.direction !== 'ABSTENERSE' && (!highlightedTrade || signal.id !== highlightedTrade.signalId)) {
      drawPriceTag(signal.entry, `${signal.direction}`, '#0EA5E9', false);
    } else if (!highlightedTrade && signal.direction === 'ABSTENERSE') {
      const last = visibleCandles[visibleCandles.length - 1];
      drawPriceTag(last.close, last.close.toFixed(5), isDark ? '#334155' : '#475569', false);
    }

    // X-axis timestamps
    ctx.fillStyle = '#64748B';
    ctx.font = '10px "JetBrains Mono", monospace';
    const labelStride = Math.max(1, Math.floor(visibleCandles.length / 6));
    for (let i = 0; i < visibleCandles.length; i += labelStride) {
      const c = visibleCandles[i];
      const dt = new Date(c.time * 1000);
      const hh = dt.getHours().toString().padStart(2, '0');
      const mm = dt.getMinutes().toString().padStart(2, '0');
      const x = padLeft + i * barStep;
      ctx.fillText(`${hh}:${mm}`, x, dims.height - 8);
    }

    // Hover crosshair
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visibleCandles.length) {
      const x = padLeft + hoverIdx * barStep + barStep / 2;
      ctx.strokeStyle = isDark ? 'rgba(226, 232, 240, 0.28)' : 'rgba(15, 23, 42, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, dims.height - padBottom);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [visibleCandles, chartLayout, technical, signal, autoTrades, highlightedTrade, showTradesOnChart, renderTradesOverlay, showOrderBlocks, showFvg, showLiquidity, showEmas, isDark, dims, hoverIdx]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - 12;
    const plotW = dims.width - 12 - 72;
    if (x < 0 || x > plotW) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.floor((x / plotW) * visibleCandles.length);
    setHoverIdx(Math.max(0, Math.min(visibleCandles.length - 1, idx)));
  };

  const hoveredCandle =
    hoverIdx !== null && visibleCandles[hoverIdx]
      ? visibleCandles[hoverIdx]
      : visibleCandles[visibleCandles.length - 1];

  return (
    <div ref={containerRef} className="relative w-full select-none">
      {hoveredCandle && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 border-b border-slate-200 dark:border-slate-800/80 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          <span>
            O <strong className="text-slate-900 dark:text-slate-200">{hoveredCandle.open.toFixed(5)}</strong>
          </span>
          <span>
            H <strong className="text-slate-900 dark:text-slate-200">{hoveredCandle.high.toFixed(5)}</strong>
          </span>
          <span>
            L <strong className="text-slate-900 dark:text-slate-200">{hoveredCandle.low.toFixed(5)}</strong>
          </span>
          <span>
            C <strong className={hoveredCandle.close >= hoveredCandle.open ? 'text-emerald-500' : 'text-rose-500'}>{hoveredCandle.close.toFixed(5)}</strong>
          </span>
          <span className="ml-auto text-slate-400 dark:text-slate-500">
            EMA20 <span className="text-sky-500">{technical.ema20.toFixed(5)}</span> · EMA50 <span className="text-amber-500">{technical.ema50.toFixed(5)}</span>
          </span>
        </div>
      )}
      <div className="relative w-full">
        <canvas
          ref={canvasRef}
          style={{ width: `${dims.width}px`, height: `${dims.height}px` }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
          className="block w-full cursor-crosshair"
        />
        {chartLayout && renderTradesOverlay && renderTradesOverlay(chartLayout)}
        <div
          className="pointer-events-none absolute top-2.5 right-20 px-2 py-0.5 rounded bg-[#0E233E]/90 border border-slate-600/80 text-[11px] font-mono font-semibold tabular-nums text-white shadow-sm"
          title={`Tiempo restante de vela ${selectedTimeframe}`}
        >
          {candleCountdown}
        </div>
      </div>
    </div>
  );
};
