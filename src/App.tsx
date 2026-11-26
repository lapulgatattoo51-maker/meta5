import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Check,
  Copy,
  Cpu,
  Download,
  Globe2,
  Lock,
  Moon,
  Shield,
  ShieldCheck,
  Sun,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import type { AutoTradeRecord, MarketOverviewPayload, SecurityStatus, StrategyPresetId, Timeframe } from './types/forex';
import { TerminalView } from './components/TerminalView';
import { InteligenciaGlobalView } from './components/InteligenciaGlobalView';
import { RiskGuardianView } from './components/RiskGuardianView';
import { MotorIAView } from './components/MotorIAView';
import { LaboratorioView } from './components/LaboratorioView';
import { EstadisticasView } from './components/EstadisticasView';
import { QuantDatabaseView } from './components/QuantDatabaseView';
import { SeguridadBrokerView } from './components/SeguridadBrokerView';
import {
  playTradeAlertSound,
  triggerBrowserPushNotification,
  useOnlineStatus,
  usePWAInstall,
} from './hooks/usePWAInstall';

type TabKey = 'terminal' | 'inteligencia' | 'motor' | 'guardian' | 'seguridad';
type MotorSubTab = 'engine' | 'stats' | 'lab' | 'db';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('terminal');
  const [motorSubTab, setMotorSubTab] = useState<MotorSubTab>('engine');
  const [selectedTimeframe, setSelectedTimeframe] = useState<Timeframe>('M15');
  const [isDark, setIsDark] = useState(true);
  const [overview, setOverview] = useState<MarketOverviewPayload | null>(null);
  const [securityStatus, setSecurityStatus] = useState<SecurityStatus | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Entry Alerts (Push + Sound + Actionable Copy Banner for MT5 execution)
  const [entryAlert, setEntryAlert] = useState<AutoTradeRecord | null>(null);
  const [copiedAlertId, setCopiedAlertId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [pushPerm, setPushPerm] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const seenLiveTradeIdsRef = useRef<Set<string>>(new Set());
  const seenClosedTradeIdsRef = useRef<Set<string>>(new Set());
  const tradesBootstrappedRef = useRef(false);
  const lastNotifiedSignalIdRef = useRef<string | null>(null);

  // Platform lock login form state
  const [lockPasscode, setLockPasscode] = useState('');
  const [lockTotp, setLockTotp] = useState('');
  const [lockError, setLockError] = useState<string | null>(null);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  const fetchOverview = useCallback(async (tf: Timeframe) => {
    const res = await fetch(`/api/market/overview?tf=${tf}`);
    if (res.ok) {
      const data: MarketOverviewPayload = await res.json();
      setOverview(data);
    }
  }, []);

  const fetchSecurity = useCallback(async (token: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/api/security/status', { headers });
    if (res.ok) {
      const data: SecurityStatus = await res.json();
      setSecurityStatus(data);
    }
  }, []);

  useEffect(() => {
    void fetchOverview(selectedTimeframe);
    void fetchSecurity(authToken);
  }, [selectedTimeframe, authToken, fetchOverview, fetchSecurity]);

  // Live SSE Tick & Signal Stream
  useEffect(() => {
    const es = new EventSource(`/api/market/stream?tf=${selectedTimeframe}`);
    es.addEventListener('tick', (event) => {
      try {
        const tick = JSON.parse((event as MessageEvent).data);
        setOverview((prev) => {
          if (!prev) return prev;
          const candles = [...prev.candles];
          if (tick.lastCandle && candles.length > 0) {
            const last = candles[candles.length - 1];
            if (tick.lastCandle.time === last.time) {
              candles[candles.length - 1] = tick.lastCandle;
            } else if (tick.lastCandle.time > last.time) {
              candles.push(tick.lastCandle);
              if (candles.length > 160) candles.shift();
            }
          }
          return {
            ...prev,
            bid: tick.bid,
            ask: tick.ask,
            spreadPips: tick.spreadPips,
            dataSource: tick.dataSource ?? prev.dataSource,
            lastTickTimestamp: tick.lastTickTimestamp ?? prev.lastTickTimestamp,
            mt5Bridge: tick.mt5Bridge ?? prev.mt5Bridge,
            session: tick.session,
            serverTime: tick.serverTime,
            candles,
            currentSignal: tick.currentSignal ?? prev.currentSignal,
            riskState: tick.riskState ?? prev.riskState,
            guardianState: tick.guardianState ?? prev.guardianState,
            guardianAssessment: tick.guardianAssessment ?? prev.guardianAssessment,
            notifications: tick.notifications ?? prev.notifications,
            quantFeatures: tick.quantFeatures ?? prev.quantFeatures,
            detailedRegime: tick.detailedRegime ?? prev.detailedRegime,
            tripleBarrier: tick.tripleBarrier ?? prev.tripleBarrier,
            triConsensus: tick.triConsensus ?? prev.triConsensus,
            dataQuality: tick.dataQuality ?? prev.dataQuality,
            pipelineStages: tick.pipelineStages ?? prev.pipelineStages,
            databaseTables: tick.databaseTables ?? prev.databaseTables,
            macroContext: tick.macroContext ?? prev.macroContext,
            strategyRanking: tick.strategyRanking ?? prev.strategyRanking,
            abstentionTracker: tick.abstentionTracker ?? prev.abstentionTracker,
            microstructure: tick.microstructure ?? prev.microstructure,
            institutionalLiquidity: tick.institutionalLiquidity ?? prev.institutionalLiquidity,
            modelDrift: tick.modelDrift ?? prev.modelDrift,
            driftAlert: tick.modelDrift ? tick.modelDrift.status !== 'ESTABLE' : prev.driftAlert,
            executionQuality: tick.executionQuality ?? prev.executionQuality,
            signalAutopsies: tick.signalAutopsies ?? prev.signalAutopsies,
            cotIntelligence: tick.cotIntelligence ?? prev.cotIntelligence,
            globalMacro: tick.globalMacro ?? prev.globalMacro,
            researchIntelligence: tick.researchIntelligence ?? prev.researchIntelligence,
            calendar: tick.calendar ?? prev.calendar,
            quantConfig: tick.quantConfig ?? prev.quantConfig,
            riskConfig: tick.riskConfig ?? prev.riskConfig,
            quantResearch: tick.quantResearch ?? prev.quantResearch,
            autoTrades: tick.autoTrades ?? prev.autoTrades,
            autoTradeStats: tick.autoTradeStats ?? prev.autoTradeStats,
          };
        });
      } catch {
        // ignore malformed tick
      }
    });
    return () => es.close();
  }, [selectedTimeframe]);

  // Monitor new automatic EN_VIVO entries & closures to trigger immediate alerts (Banner + Sound + Push)
  useEffect(() => {
    const trades = overview?.autoTrades;
    if (!trades) return;

    const liveTrades = trades.filter((t) => t.origin === 'EN_VIVO');

    if (!tradesBootstrappedRef.current) {
      tradesBootstrappedRef.current = true;
      for (const t of liveTrades) {
        seenLiveTradeIdsRef.current.add(t.id);
        if (t.status !== 'ABIERTA') {
          seenClosedTradeIdsRef.current.add(t.id);
        }
      }
      // Show banner silently if a live trade is currently open on initial load
      const currentlyOpen = liveTrades.find((t) => t.status === 'ABIERTA');
      if (currentlyOpen) {
        setEntryAlert(currentlyOpen);
      }
      return;
    }

    for (const t of liveTrades) {
      if (!seenLiveTradeIdsRef.current.has(t.id)) {
        seenLiveTradeIdsRef.current.add(t.id);
        setEntryAlert(t);
        setActionFeedback(
          `ALERTA DE ENTRADA ${t.direction} EUR/USD @ ${t.entryPrice.toFixed(5)} · SL ${t.stopLoss.toFixed(5)} · TP1 ${t.takeProfit1.toFixed(5)} · ${t.lots.toFixed(2)} lotes (${t.strategyName})`
        );
        if (soundEnabled) {
          playTradeAlertSound(t.direction);
        }
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          void triggerBrowserPushNotification(
            `NUEVA ENTRADA ${t.direction} · EUR/USD`,
            `Entrada ${t.entryPrice.toFixed(5)} | SL ${t.stopLoss.toFixed(5)} | TP1 ${t.takeProfit1.toFixed(5)} | TP2 ${t.takeProfit2.toFixed(5)} | Lote ${t.lots.toFixed(2)}`,
            `entry-${t.id}`
          );
        }
      } else if (t.status !== 'ABIERTA' && !seenClosedTradeIdsRef.current.has(t.id)) {
        seenClosedTradeIdsRef.current.add(t.id);
        if (soundEnabled) {
          playTradeAlertSound('CLOSED');
        }
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          void triggerBrowserPushNotification(
            `OPERACIÓN ${t.status} · ${t.direction} EUR/USD`,
            `Resultado ${t.pnlPips >= 0 ? '+' : ''}${t.pnlPips.toFixed(1)} pips (${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd.toFixed(2)}) · Salida ${t.exitPrice?.toFixed(5) ?? '—'}`,
            `close-${t.id}`
          );
        }
      }
    }
  }, [overview?.autoTrades, soundEnabled]);

  // Signal-level push alert when a new actionable signal appears
  useEffect(() => {
    const sig = overview?.currentSignal;
    if (!sig || sig.direction === 'ABSTENERSE') return;
    if (lastNotifiedSignalIdRef.current === null) {
      lastNotifiedSignalIdRef.current = sig.id;
      return;
    }
    if (lastNotifiedSignalIdRef.current !== sig.id) {
      lastNotifiedSignalIdRef.current = sig.id;
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        void triggerBrowserPushNotification(
          `SEÑAL ${sig.direction} · EUR/USD (${sig.timeframe})`,
          `Entrada ${sig.entry.toFixed(5)} | SL ${sig.stopLoss.toFixed(5)} | TP1 ${sig.takeProfit1.toFixed(5)} | Confianza ${sig.confidence}%`,
          `sig-${sig.id}`
        );
      }
    }
  }, [overview?.currentSignal]);

  const handleEnableAlerts = async () => {
    setSoundEnabled(true);
    playTradeAlertSound('TEST');
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPerm('unsupported');
      setActionFeedback('Alertas sonoras y visuales en pantalla activadas (este navegador no soporta Push nativo).');
      return;
    }
    const res = await triggerBrowserPushNotification(
      'FOREX AI QUANT · Alertas Activadas',
      'Recibirás notificaciones push y alerta sonora cada vez que el sistema tome una entrada BUY o SELL.'
    );
    setPushPerm(res);
    setActionFeedback(
      res === 'granted'
        ? 'Alertas Push + Sonido activadas: recibirás aviso inmediato con Entrada, SL y TP1 en cada operación.'
        : 'Alerta sonora y banner en pantalla activados (permite notificaciones del navegador para recibir Push en segundo plano).'
    );
  };

  const handleCopyMt5Params = async (t: AutoTradeRecord) => {
    const text = `EUR/USD ${t.direction} | Entrada: ${t.entryPrice.toFixed(5)} | SL: ${t.stopLoss.toFixed(5)} | TP1: ${t.takeProfit1.toFixed(5)} | TP2: ${t.takeProfit2.toFixed(5)} | Lotes: ${t.lots.toFixed(2)} | Estrategia: ${t.strategyName} (${t.timeframe})`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAlertId(t.id);
      setTimeout(() => setCopiedAlertId((curr) => (curr === t.id ? null : curr)), 2500);
    } catch {
      setActionFeedback(text);
    }
  };

  const handleEvaluateSignal = async (refreshCandles = false) => {
    setIsEvaluating(true);
    setActionFeedback(null);
    try {
      const res = await fetch('/api/signals/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: selectedTimeframe, refreshCandles }),
      });
      const data = await res.json();
      if (res.ok && data.overview) {
        setOverview(data.overview);
        const s = data.signal;
        setActionFeedback(
          s.direction === 'ABSTENERSE'
            ? `Evaluación en tiempo real (${s.timeframe}): Sistema en ABSTENERSE (${s.confidence}%) — ${s.abstentionReason}`
            : `Nueva señal ${s.direction} detectada en ${s.timeframe} (${s.confidence}% confianza) @ ${s.entry.toFixed(5)}.`
        );
      }
    } finally {
      setIsEvaluating(false);
    }
  };

  const handleExecuteManual = async () => {
    setActionFeedback(null);
    if (!authToken) {
      setActionFeedback('Inicie sesión de operador (y verifique 2FA si está activo) en Bróker y 2FA antes de enviar órdenes.');
      setActiveTab('seguridad');
      return;
    }
    const res = await fetch('/api/signals/execute', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json();
    if (!res.ok) {
      setActionFeedback(data.error ?? 'No se pudo ejecutar la orden.');
    } else {
      setActionFeedback(`Orden manual ${data.signal.direction} enviada al bróker y registrada en la auditoría SHA-256.`);
      await fetchOverview(selectedTimeframe);
    }
  };

  const handleToggleAutoTrade = async (enabled: boolean) => {
    setActionFeedback(null);
    const res = await fetch('/api/autotrade/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled,
        timeframe: selectedTimeframe,
        enabledPresets: overview?.quantConfig.enabledPresets,
      }),
    });
    const data = await res.json();
    if (res.ok && data.overview) {
      setOverview(data.overview);
      setActionFeedback(
        enabled
          ? 'Auto-Trading ACTIVADO: el motor está escaneando en vivo cada 3s y ejecutará entradas reales apenas confirme ventaja.'
          : 'Auto-Trading PAUSADO: las nuevas señales permanecerán en modo monitoreo.'
      );
    } else {
      setActionFeedback(data.error ?? 'No se pudo cambiar el modo de Auto-Trading.');
    }
  };

  const handleTogglePreset = async (preset: StrategyPresetId) => {
    if (!overview) return;
    const current: StrategyPresetId[] = overview.quantConfig.enabledPresets ?? [
      'sr_liquidity',
      'tendencia',
      'smart_multitf',
      'scalping_m1_m5',
      'ruptura_retesteo',
    ];
    const exists = current.includes(preset);
    const next = exists
      ? current.length > 1
        ? current.filter((p) => p !== preset)
        : current
      : [...current, preset];
    const res = await fetch('/api/autotrade/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabledPresets: next, timeframe: selectedTimeframe }),
    });
    const data = await res.json();
    if (res.ok && data.overview) {
      setOverview(data.overview);
    }
  };

  const handleCloseAutoTrade = async (tradeId: string) => {
    setActionFeedback(null);
    const res = await fetch('/api/autotrade/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tradeId, timeframe: selectedTimeframe }),
    });
    const data = await res.json();
    if (res.ok && data.overview) {
      setOverview(data.overview);
      const t = data.trade;
      if (t) {
        setActionFeedback(
          `Operación ${t.direction} cerrada (${t.status}): ${t.pnlPips >= 0 ? '+' : ''}${t.pnlPips} pips (${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd.toFixed(2)} neto).`
        );
      }
    } else {
      setActionFeedback(data.error ?? 'No se pudo cerrar la operación abierta.');
    }
  };

  const handleTestPush = async () => {
    const res = await fetch('/api/notifications/test', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setOverview((prev) => (prev ? { ...prev, notifications: data.notifications } : prev));
    }
  };

  const handleMarkAllRead = async () => {
    const res = await fetch('/api/notifications/read-all', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setOverview((prev) => (prev ? { ...prev, notifications: data.notifications } : prev));
    }
  };

  const handleToggleActiveTimeframe = async (tf: Timeframe) => {
    if (!overview || !authToken) return;
    const current = overview.riskConfig.activeTimeframes;
    const next = current.includes(tf)
      ? current.length > 1
        ? current.filter((x) => x !== tf)
        : current
      : [...current, tf];
    const res = await fetch('/api/risk/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ activeTimeframes: next, selectedTimeframe }),
    });
    if (res.ok) {
      await fetchOverview(selectedTimeframe);
    }
  };

  const handleSimulateNewsLock = async (active: boolean) => {
    if (!authToken) return;
    const res = await fetch('/api/calendar/simulate-news', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ active }),
    });
    if (res.ok) {
      await fetchOverview(selectedTimeframe);
    }
  };

  const handleUnlockPlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockError(null);
    const res = await fetch('/api/security/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: lockPasscode, totpCode: lockTotp }),
    });
    const data = await res.json();
    if (!res.ok) {
      setLockError(data.error ?? 'Error de verificación 2FA.');
    } else {
      setLockPasscode('');
      setLockTotp('');
      setAuthToken(data.token);
      setSecurityStatus(data.status);
    }
  };

  const isPlatformLocked =
    securityStatus?.fullPlatformLock &&
    (!securityStatus.isAuthenticated || !securityStatus.twoFactorVerifiedInSession);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B111A] dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B111A]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line brand wordmark */}
          <button
            onClick={() => setActiveTab('terminal')}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            FOREX AI QUANT
          </button>

          {/* Zone 2: 5 concise single-line nav links (desktop) */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                ['terminal', 'Terminal'],
                ['inteligencia', 'Inteligencia'],
                ['motor', 'Motor y Lab'],
                ['guardian', 'Risk Guardian'],
                ['seguridad', 'Bróker y 2FA'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setActiveTab(key)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeTab === key
                    ? 'border-sky-500 text-slate-900 dark:text-white'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary CTA */}
          <div className="shrink-0">
            <button
              onClick={() => handleEvaluateSignal()}
              disabled={isEvaluating || Boolean(isPlatformLocked)}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {isEvaluating ? 'Evaluando...' : 'Evaluar Señal IA'}
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Sub-Toolbar (Theme, PWA Install, Guardian & 2FA Status) */}
      <div className="border-b border-slate-200 dark:border-slate-800/80 bg-white/60 dark:bg-[#0E1521]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>EUR/USD · Análisis Cuantitativo 24/7</span>
            <span aria-hidden="true">·</span>
            <span>
              Guardian:{' '}
              <strong
                className={
                  overview?.guardianAssessment?.protectionLevel === 'NIVEL_1_NORMAL'
                    ? 'text-emerald-500'
                    : overview?.guardianAssessment?.protectionLevel === 'NIVEL_2_PREVENTIVO'
                    ? 'text-amber-500'
                    : 'text-rose-500'
                }
              >
                {overview?.guardianAssessment?.totalScore ?? 0}/100
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {securityStatus?.twoFactorEnabled
                ? securityStatus.isAuthenticated
                  ? '2FA Verificado'
                  : '2FA Activo (Sesión pendiente)'
                : '2FA disponible en Bróker y 2FA'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => void handleEnableAlerts()}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                pushPerm === 'granted'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20'
              }`}
              title="Activar notificaciones Push del navegador y alerta sonora por cada entrada"
            >
              <Bell className="w-3.5 h-3.5" />
              {pushPerm === 'granted' ? 'Alertas Push: Activas' : 'Activar Alertas Push'}
            </button>

            <button
              onClick={() => setSoundEnabled((s) => !s)}
              aria-label="Alternar sonido de alerta"
              title={soundEnabled ? 'Sonido de alerta activado' : 'Sonido de alerta silenciado'}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-500" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
            </button>

            {!isInstalled && isInstallable && (
              <button
                onClick={() => void install()}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Instalar App
              </button>
            )}

            {!isInstalled && isIOS && (
              <button
                onClick={() => setShowIOSGuide(true)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Instalar iOS
              </button>
            )}

            <button
              onClick={() => setActiveTab('seguridad')}
              className="flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
              {securityStatus?.isAuthenticated ? 'Operador Activo' : 'Acceso Operador'}
            </button>

            <button
              onClick={() => setIsDark((d) => !d)}
              aria-label="Cambiar tema claro u oscuro"
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-10">
        {isPlatformLocked ? (
          <div className="max-w-md mx-auto my-12 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-sky-500" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Plataforma Protegida por 2FA
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              El bloqueo global con autenticación de dos factores está activo. Ingrese su clave de operador y el código TOTP de 6 dígitos para acceder a FOREX AI PRO.
            </p>
            {lockError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-500">
                {lockError}
              </div>
            )}
            <form onSubmit={handleUnlockPlatform} className="space-y-3 text-xs">
              <input
                type="password"
                value={lockPasscode}
                onChange={(e) => setLockPasscode(e.target.value)}
                placeholder="Clave de operador"
                required
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={lockTotp}
                onChange={(e) => setLockTotp(e.target.value)}
                placeholder="Código 2FA (6 dígitos)"
                required
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
              >
                Desbloquear Terminal
              </button>
            </form>
          </div>
        ) : !overview || !securityStatus ? (
          <div className="space-y-4">
            <div className="h-20 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
            <div className="h-96 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
          </div>
        ) : (
          <>
            {/* Actionable Live Trade Entry Alert Banner (visible on all tabs for instant manual execution) */}
            {entryAlert && (
              <div
                className={`mb-5 rounded-xl border p-4 ${
                  entryAlert.direction === 'BUY'
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-rose-500/40 bg-rose-500/10'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    {entryAlert.direction === 'BUY' ? (
                      <TrendingUp className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                    ) : (
                      <TrendingDown className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm font-bold ${
                            entryAlert.direction === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          ALERTA DE ENTRADA · {entryAlert.direction} EUR/USD
                        </span>
                        <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                          {entryAlert.strategyName} ({entryAlert.timeframe})
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {new Date(entryAlert.openedAt).toLocaleTimeString('es-ES', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                        El motor tomó esta entrada automáticamente en Demo. Copia estos parámetros si deseas ejecutarla también en tu MetaTrader 5:
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={() => void handleCopyMt5Params(entryAlert)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {copiedAlertId === entryAlert.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          Copiado para MT5
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar Entrada / SL / TP
                        </>
                      )}
                    </button>
                    {activeTab !== 'terminal' && (
                      <button
                        onClick={() => setActiveTab('terminal')}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F1724] text-slate-800 dark:text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Ver en Gráfico
                      </button>
                    )}
                    <button
                      onClick={() => setEntryAlert(null)}
                      aria-label="Cerrar alerta de entrada"
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono tabular-nums">
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-[#0F1724]/90">
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Entrada</div>
                    <div className="font-bold text-slate-900 dark:text-white">{entryAlert.entryPrice.toFixed(5)}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-[#0F1724]/90">
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Stop Loss (SL)</div>
                    <div className="font-bold text-rose-500">{entryAlert.stopLoss.toFixed(5)}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-[#0F1724]/90">
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Take Profit 1</div>
                    <div className="font-bold text-emerald-500">{entryAlert.takeProfit1.toFixed(5)}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-[#0F1724]/90">
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Take Profit 2</div>
                    <div className="font-bold text-emerald-500">{entryAlert.takeProfit2.toFixed(5)}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/90 dark:bg-[#0F1724]/90">
                    <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Lotaje / Conf.</div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {entryAlert.lots.toFixed(2)} lotes · {entryAlert.confidencePct}%
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'terminal' && (
              <TerminalView
                overview={overview}
                selectedTimeframe={selectedTimeframe}
                onSelectTimeframe={setSelectedTimeframe}
                onEvaluateReal={handleEvaluateSignal}
                onExecuteManual={handleExecuteManual}
                onToggleAutoTrade={handleToggleAutoTrade}
                onTogglePreset={handleTogglePreset}
                onCloseAutoTrade={handleCloseAutoTrade}
                onTestPush={handleTestPush}
                onMarkAllRead={handleMarkAllRead}
                onOpenGuardian={() => setActiveTab('guardian')}
                onOpenBrokerMt5={() => setActiveTab('seguridad')}
                operatorEmail={securityStatus.operatorEmail}
                isDark={isDark}
                isEvaluating={isEvaluating}
                actionFeedback={actionFeedback}
              />
            )}

            {activeTab === 'inteligencia' && (
              <InteligenciaGlobalView
                overview={overview}
                onRefreshOverview={() => fetchOverview(selectedTimeframe)}
              />
            )}

            {activeTab === 'guardian' && (
              <RiskGuardianView
                overview={overview}
                authToken={authToken}
                onRefreshOverview={() => fetchOverview(selectedTimeframe)}
                onJumpToSecurity={() => setActiveTab('seguridad')}
              />
            )}

            {activeTab === 'motor' && (
              <div className="space-y-6">
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <h1 className="text-base font-bold text-slate-900 dark:text-white">
                      FOREX AI QUANT ENGINE — Investigación, Consenso y Validación
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Motor multi-estrategia, detector de deriva PSI, autopsia forense, Monte Carlo 500x y base de datos cuantitativa
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0F1724] border border-slate-200 dark:border-slate-800 rounded-lg">
                    {(
                      [
                        ['engine', 'Motor IA y Estrategias'],
                        ['stats', 'Estadísticas y Autopsy'],
                        ['lab', 'Lab Monte Carlo'],
                        ['db', `Base de Datos (${overview.databaseTables.length})`],
                      ] as const
                    ).map(([subKey, subLabel]) => (
                      <button
                        key={subKey}
                        onClick={() => setMotorSubTab(subKey)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          motorSubTab === subKey
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {subLabel}
                      </button>
                    ))}
                  </div>
                </div>

                {motorSubTab === 'engine' && (
                  <MotorIAView
                    overview={overview}
                    selectedTimeframe={selectedTimeframe}
                    onToggleActiveTimeframe={handleToggleActiveTimeframe}
                    onSimulateNewsLock={handleSimulateNewsLock}
                    onRefreshOverview={() => fetchOverview(selectedTimeframe)}
                    authToken={authToken}
                  />
                )}

                {motorSubTab === 'stats' && <EstadisticasView overview={overview} />}

                {motorSubTab === 'lab' && (
                  <LaboratorioView
                    authToken={authToken}
                    lastTrainedAt={overview.lastTrainedAt}
                    dataQuality={overview.dataQuality}
                    onRetrainComplete={() => fetchOverview(selectedTimeframe)}
                  />
                )}

                {motorSubTab === 'db' && <QuantDatabaseView tables={overview.databaseTables} />}
              </div>
            )}

            {activeTab === 'seguridad' && (
              <SeguridadBrokerView
                overview={overview}
                securityStatus={securityStatus}
                authToken={authToken}
                onAuthChange={(tok, st) => {
                  setAuthToken(tok);
                  setSecurityStatus(st);
                }}
                onRefreshOverview={() => fetchOverview(selectedTimeframe)}
              />
            )}
          </>
        )}
      </main>

      {/* Quiet Institutional Disclaimer Footer (Desktop) */}
      <footer className="hidden md:block border-t border-slate-200 dark:border-slate-800 py-4 px-6 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>FOREX AI QUANT ENGINE — QUANT RESEARCH PRO · Inteligencia cuantitativa multidimensional EUR/USD</span>
          <span>
            Aviso: ninguna aplicación garantiza riesgo 0%. El AI Risk Guardian reduce exposición mediante capas independientes; valide siempre en cuenta demo.
          </span>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (< 768px, strictly compact within 15% height cap) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 dark:bg-[#0B111A]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center">
        {(
          [
            ['terminal', 'Terminal', Activity],
            ['inteligencia', 'Macro', Globe2],
            ['motor', 'QuantLab', Cpu],
            ['guardian', 'Guardian', ShieldCheck],
            ['seguridad', '2FA', Shield],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setActiveTab(key)}
            className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              activeTab === key ? 'text-sky-500' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Offline Connectivity Indicator */}
      {!isOnline && (
        <div className="fixed bottom-16 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg">
          <WifiOff className="w-3.5 h-3.5" />
          Sin conexión — Mostrando datos en caché
        </div>
      )}

      {/* iOS Safari Install Guide Modal */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white dark:bg-[#0F1724] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Instalar en iPhone / iPad</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              1. Pulse el botón <strong>Compartir</strong> en la barra inferior de Safari.
              <br />
              2. Deslice hacia abajo y seleccione <strong>Añadir a pantalla de inicio</strong> para recibir acceso directo y alertas sincronizadas.
            </p>
            <button
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-lg bg-sky-600 text-white text-xs font-semibold cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
