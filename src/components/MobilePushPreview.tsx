import React, { useState } from 'react';
import { Bell, CheckCircle2, Smartphone, AlertTriangle } from 'lucide-react';
import type { PushNotificationItem, SignalCandidate } from '../types/forex';
import { playTradeAlertSound, triggerBrowserPushNotification } from '../hooks/usePWAInstall';

interface MobilePushPreviewProps {
  signal: SignalCandidate;
  notifications: PushNotificationItem[];
  onTestPush: () => Promise<void>;
  onMarkAllRead: () => Promise<void>;
}

export const MobilePushPreview: React.FC<MobilePushPreviewProps> = ({
  signal,
  notifications,
  onTestPush,
  onMarkAllRead,
}) => {
  const [permState, setPermState] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );
  const [sending, setSending] = useState(false);

  const handleTest = async () => {
    setSending(true);
    try {
      playTradeAlertSound('TEST');
      await onTestPush();
      const title =
        signal.direction === 'ABSTENERSE'
          ? 'FOREX AI PRO · Disciplina: Abstención'
          : `FOREX AI PRO · SEÑAL ${signal.direction} EUR/USD`;
      const body =
        signal.direction === 'ABSTENERSE'
          ? signal.abstentionReason ?? 'Sin ventaja estadística actual.'
          : `Entrada ${signal.entry.toFixed(5)} | SL ${signal.stopLoss.toFixed(5)} | TP ${signal.takeProfit1.toFixed(5)} | Confianza ${signal.confidence}%`;
      const res = await triggerBrowserPushNotification(title, body, 'forex-ai-pro-test');
      setPermState(res);
    } finally {
      setSending(false);
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-sky-500" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Notificaciones Push Móvil
          </h3>
        </div>
        <button
          onClick={handleTest}
          disabled={sending}
          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          {sending ? 'Enviando...' : 'Probar Push Real'}
        </button>
      </div>

      {/* Realistic Mobile Alert Card Preview */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A]">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
          <span>Vista previa en móvil</span>
          <span>Permiso: {permState === 'granted' ? 'Activo' : permState === 'denied' ? 'Bloqueado' : 'Pendiente'}</span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131D2D] p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              FOREX AI PRO
            </span>
            <span className="text-xs font-mono text-slate-400">Ahora</span>
          </div>

          {signal.direction !== 'ABSTENERSE' ? (
            <>
              <div className="flex items-center justify-between mb-1">
                <span className={`text-sm font-bold ${signal.direction === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                  {signal.direction} · EUR/USD
                </span>
                <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  Score {signal.opportunityScore ?? signal.confidence}/100 · Pg {signal.confidence}%
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                {signal.strategyName ?? 'Smart Entry'} · Temporalidad {signal.timeframe}
              </p>

              <div className="grid grid-cols-3 gap-2 py-2 border-y border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-slate-400 text-[11px]">Entrada</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{signal.entry.toFixed(5)}</div>
                </div>
                <div>
                  <div className="text-slate-400 text-[11px]">SL (ATR)</div>
                  <div className="font-semibold text-rose-500">{signal.stopLoss.toFixed(5)}</div>
                </div>
                <div>
                  <div className="text-slate-400 text-[11px]">Take Profit</div>
                  <div className="font-semibold text-emerald-500">{signal.takeProfit1.toFixed(5)}</div>
                </div>
              </div>

              {signal.expectedValue && (
                <div className="mt-2 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-slate-500 dark:text-slate-400">
                    Costos ${signal.expectedValue.executionCostUsd} ({signal.expectedValue.executionCostPips}p)
                  </span>
                  <span className="font-semibold text-emerald-500">
                    EV {signal.expectedValue.evUsd >= 0 ? '+' : ''}${signal.expectedValue.evUsd}
                  </span>
                </div>
              )}

              <div className="mt-2.5 space-y-1 text-xs">
                {signal.confirmations.slice(0, 5).map((c) => (
                  <div key={c.label} className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span className="text-slate-400 truncate mr-2">{c.label}</span>
                    <span className="font-mono font-medium truncate tabular-nums">{c.value}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="flex items-start gap-2.5 py-1">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-amber-500">
                  MODO DISCIPLINA · ABSTENERSE
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                  {signal.abstentionReason}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Recent Push Feed */}
      <div className="p-4">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            <Bell className="w-3.5 h-3.5 text-slate-400" />
            <span>Historial de alertas ({unreadCount} sin leer)</span>
          </div>
          {unreadCount > 0 && (
            <button
              onClick={onMarkAllRead}
              className="text-xs text-sky-500 hover:text-sky-400 font-medium cursor-pointer"
            >
              Marcar leídas
            </button>
          )}
        </div>

        {notifications.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
            Sin alertas emitidas todavía. Use «Probar Push Real» o evalúe una señal.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-48 overflow-y-auto">
            {notifications.slice(0, 6).map((n) => (
              <div key={n.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                    {!n.read && <CheckCircle2 className="w-3 h-3 text-sky-500 shrink-0" />}
                    <span className="truncate">{n.title}</span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">{n.reason}</p>
                </div>
                <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                  {new Date(n.timestamp).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
