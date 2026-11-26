import React, { useEffect, useState } from 'react';
import { Database, Download, KeyRound, Lock, Network, ShieldCheck, ShieldAlert, CheckCircle2, Copy, RefreshCw, Eye, EyeOff, Radio } from 'lucide-react';
import type {
  AuditLogEntry,
  MarketOverviewPayload,
  RiskConfig,
  RiskProfile,
  SecurityStatus,
} from '../types/forex';

interface SeguridadBrokerViewProps {
  overview: MarketOverviewPayload;
  securityStatus: SecurityStatus;
  authToken: string | null;
  onAuthChange: (token: string | null, status: SecurityStatus) => void;
  onRefreshOverview: () => Promise<void>;
}

export const SeguridadBrokerView: React.FC<SeguridadBrokerViewProps> = ({
  overview,
  securityStatus,
  authToken,
  onAuthChange,
  onRefreshOverview,
}) => {
  // Risk form local state
  const [riskForm, setRiskForm] = useState<RiskConfig>(overview.riskConfig);
  const [riskMsg, setRiskMsg] = useState<string | null>(null);

  // Broker connector local state
  const [selectedBrokerId, setSelectedBrokerId] = useState<string>(
    overview.brokers.find((b) => b.status === 'CONECTADO')?.id ?? overview.brokers[0].id
  );
  const [brokerAccount, setBrokerAccount] = useState('');
  const [brokerKey, setBrokerKey] = useState('');
  const [brokerEndpoint, setBrokerEndpoint] = useState('');
  const [brokerMsg, setBrokerMsg] = useState<string | null>(null);

  // Auth & 2FA TOTP state
  const [claimEmail, setClaimEmail] = useState(securityStatus.operatorEmail);
  const [passcode, setPasscode] = useState('');
  const [loginTotp, setLoginTotp] = useState('');
  const [needs2faInLogin, setNeeds2faInLogin] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);

  const [enrollData, setEnrollData] = useState<{ secret: string; otpauthUri: string; qrDataUrl: string } | null>(null);
  const [enrollCode, setEnrollCode] = useState('');

  // Audit Log state
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditCategory, setAuditCategory] = useState('TODAS');
  const [chainValid, setChainValid] = useState<{ valid: boolean; checkedCount: number } | null>(null);

  // Direct MetaTrader 5 Bridge state
  const [mt5Config, setMt5Config] = useState<{
    token: string;
    endpointUrl: string;
    mql5Code: string;
    pythonCode: string;
  } | null>(null);
  const [mt5Tab, setMt5Tab] = useState<'mql5' | 'python'>('mql5');
  const [showMt5Token, setShowMt5Token] = useState(false);
  const [mt5CopyFeedback, setMt5CopyFeedback] = useState<string | null>(null);

  // 12-Table Quant Database Explorer state
  const [selectedTable, setSelectedTable] = useState<string>('trading_signals');
  const [tableRows, setTableRows] = useState<Array<Record<string, unknown>>>([]);

  const loadTableRows = async (tableName = selectedTable) => {
    const res = await fetch(`/api/quant/db/table?name=${encodeURIComponent(tableName)}`);
    if (res.ok) {
      const data = await res.json();
      setTableRows(data.rows ?? []);
    }
  };

  useEffect(() => {
    void loadTableRows(selectedTable);
  }, [selectedTable, overview.lastTickTimestamp]);

  useEffect(() => {
    setRiskForm(overview.riskConfig);
  }, [overview.riskConfig]);

  const loadAudit = async (cat = auditCategory) => {
    const res = await fetch(`/api/audit?category=${encodeURIComponent(cat)}`);
    const data = await res.json();
    setAuditLogs(data.logs ?? []);
    setChainValid(data.integrity ?? null);
  };

  useEffect(() => {
    void loadAudit(auditCategory);
  }, [auditCategory]);

  const loadMt5Config = async () => {
    if (!authToken) {
      setMt5Config(null);
      return;
    }
    const res = await fetch('/api/mt5/config', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      setMt5Config({
        token: data.token,
        endpointUrl: data.endpointUrl,
        mql5Code: data.mql5Code,
        pythonCode: data.pythonCode,
      });
    }
  };

  useEffect(() => {
    void loadMt5Config();
  }, [authToken, securityStatus.twoFactorVerifiedInSession]);

  const handleRotateMt5Token = async () => {
    if (!authToken) return;
    setMt5CopyFeedback(null);
    const res = await fetch('/api/mt5/token/rotate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json();
    if (res.ok) {
      setMt5Config({
        token: data.token,
        endpointUrl: data.endpointUrl,
        mql5Code: data.mql5Code,
        pythonCode: data.pythonCode,
      });
      setMt5CopyFeedback('Token MT5 rotado. Actualice el token en su Asesor Experto o script Python.');
      await loadAudit();
    } else {
      setMt5CopyFeedback(data.error ?? 'No se pudo rotar el token.');
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMt5CopyFeedback(`${label} copiado al portapapeles.`);
    } catch {
      setMt5CopyFeedback(`Seleccione y copie manualmente ${label}.`);
    }
  };

  const handleDownloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    setRiskMsg(null);
    if (!authToken) {
      setRiskMsg('Inicie sesión de operador abajo para modificar los límites de riesgo.');
      return;
    }
    const res = await fetch('/api/risk/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(riskForm),
    });
    const data = await res.json();
    if (!res.ok) {
      setRiskMsg(data.error ?? 'Error al guardar configuración de riesgo.');
    } else {
      setRiskMsg('Parámetros de capital, Trailing Stop y Drawdown guardados en el motor.');
      await onRefreshOverview();
      await loadAudit();
    }
  };

  const handleResetBreaker = async () => {
    if (!authToken) return;
    const res = await fetch('/api/risk/reset-breaker', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json();
    if (res.ok) {
      setRiskMsg('Circuit breaker de Drawdown restablecido.');
      await onRefreshOverview();
      await loadAudit();
    } else {
      setRiskMsg(data.error ?? 'Error al restablecer.');
    }
  };

  const handleConnectBroker = async (e: React.FormEvent) => {
    e.preventDefault();
    setBrokerMsg(null);
    if (!authToken) {
      setBrokerMsg('Autenticación 2FA requerida para vincular o cambiar de bróker.');
      return;
    }
    const res = await fetch('/api/brokers/connect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        brokerId: selectedBrokerId,
        accountId: brokerAccount,
        apiKey: brokerKey,
        endpoint: brokerEndpoint,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setBrokerMsg(data.error ?? 'Error al conectar bróker.');
    } else {
      setBrokerKey('');
      setBrokerMsg('Adaptador de bróker conectado y verificado en servidor.');
      await onRefreshOverview();
      await loadAudit();
    }
  };

  const handlePingBroker = async (brokerId: string) => {
    const res = await fetch('/api/brokers/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brokerId }),
    });
    const data = await res.json();
    if (res.ok) {
      setBrokerMsg(`Latencia medida hacia ${brokerId}: ${data.latencyMs}ms`);
      await onRefreshOverview();
    }
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg(null);
    const res = await fetch('/api/security/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: claimEmail, passcode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthMsg(data.error ?? 'Error en registro de clave.');
    } else {
      setPasscode('');
      onAuthChange(data.token, data.status);
      setAuthMsg('Clave de operador configurada y sesión iniciada. Ahora puede activar 2FA TOTP.');
      await loadAudit();
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg(null);
    const res = await fetch('/api/security/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode, totpCode: loginTotp || undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.requires2FA) setNeeds2faInLogin(true);
      setAuthMsg(data.error ?? 'Acceso denegado.');
    } else {
      setPasscode('');
      setLoginTotp('');
      setNeeds2faInLogin(false);
      onAuthChange(data.token, data.status);
      setAuthMsg('Sesión de operador autenticada correctamente.');
      await loadAudit();
    }
  };

  const handleLogout = async () => {
    if (authToken) {
      await fetch('/api/security/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    }
    const statusRes = await fetch('/api/security/status');
    const st = await statusRes.json();
    onAuthChange(null, st);
    setEnrollData(null);
    await loadAudit();
  };

  const handleBegin2fa = async () => {
    if (!authToken) return;
    setAuthMsg(null);
    const res = await fetch('/api/security/2fa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json();
    if (res.ok) {
      setEnrollData({ secret: data.secret, otpauthUri: data.otpauthUri, qrDataUrl: data.qrDataUrl });
    } else {
      setAuthMsg(data.error ?? 'Error al generar QR 2FA.');
    }
  };

  const handleConfirm2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    const res = await fetch('/api/security/2fa/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ code: enrollCode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthMsg(data.error ?? 'Código inválido.');
    } else {
      setEnrollData(null);
      setEnrollCode('');
      onAuthChange(authToken, data.status);
      setAuthMsg('Autenticación de Dos Factores (2FA TOTP) activada en toda la plataforma.');
      await loadAudit();
    }
  };

  const handleTogglePlatformLock = async () => {
    if (!authToken) return;
    const res = await fetch('/api/security/platform-lock', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ locked: !securityStatus.fullPlatformLock }),
    });
    const data = await res.json();
    if (res.ok) {
      onAuthChange(authToken, data.status);
      await loadAudit();
    } else {
      setAuthMsg(data.error ?? 'No se pudo cambiar el bloqueo global.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Row 1: Risk/Capital Management + 2FA Auth Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Module 6: Capital, Trailing Stop & Max Drawdown */}
        <form
          onSubmit={handleSaveRisk}
          className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Administrador de Riesgo, Trailing Stop y Drawdown Máximo
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Protección automática de capital con Stop Loss adaptativo ATR y bloqueo por límite de pérdidas
              </p>
            </div>
            {overview.riskState.circuitBreakerActive && (
              <button
                type="button"
                onClick={handleResetBreaker}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium cursor-pointer"
              >
                Restablecer Circuit Breaker
              </button>
            )}
          </div>

          {riskMsg && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-600 dark:text-sky-300">
              {riskMsg}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Balance Cuenta ($)</span>
              <input
                type="number"
                value={riskForm.accountBalanceUsd}
                onChange={(e) => setRiskForm({ ...riskForm, accountBalanceUsd: Number(e.target.value) })}
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Perfil de Riesgo</span>
              <select
                value={riskForm.profile}
                onChange={(e) => setRiskForm({ ...riskForm, profile: e.target.value as RiskProfile })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              >
                <option value="conservador">Conservador (0.5%)</option>
                <option value="moderado">Moderado (1.0%)</option>
                <option value="agresivo">Agresivo (1.75%)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Riesgo / Operación (%)</span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="3"
                value={riskForm.riskPerTradePct}
                onChange={(e) => setRiskForm({ ...riskForm, riskPerTradePct: Number(e.target.value) })}
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Pérdida Diaria Máx (%)</span>
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="8"
                value={riskForm.maxDailyLossPct}
                onChange={(e) => setRiskForm({ ...riskForm, maxDailyLossPct: Number(e.target.value) })}
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Drawdown Máximo (%)</span>
              <input
                type="number"
                step="0.5"
                min="2"
                max="20"
                value={riskForm.maxTotalDrawdownPct}
                onChange={(e) => setRiskForm({ ...riskForm, maxTotalDrawdownPct: Number(e.target.value) })}
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Máx. Ops Simultáneas</span>
              <input
                type="number"
                min="1"
                max="5"
                value={riskForm.maxConcurrentTrades}
                onChange={(e) => setRiskForm({ ...riskForm, maxConcurrentTrades: Number(e.target.value) })}
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Activación Trailing (R)</span>
              <input
                type="number"
                step="0.1"
                min="0.5"
                max="2.5"
                value={riskForm.trailingActivationR}
                onChange={(e) => setRiskForm({ ...riskForm, trailingActivationR: Number(e.target.value) })}
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Distancia Trailing (×ATR)</span>
              <input
                type="number"
                step="0.1"
                min="0.6"
                max="3"
                value={riskForm.trailingAtrMultiplier}
                onChange={(e) => setRiskForm({ ...riskForm, trailingAtrMultiplier: Number(e.target.value) })}
                className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400 block">Modo de Operación</span>
              <select
                value={riskForm.executionMode}
                onChange={(e) => setRiskForm({ ...riskForm, executionMode: e.target.value as RiskConfig['executionMode'] })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              >
                <option value="signals_only">Solo Señales (Recomendado)</option>
                <option value="manual_confirmed">Ejecución Manual Confirmada</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={riskForm.trailingStopEnabled}
                onChange={(e) => setRiskForm({ ...riskForm, trailingStopEnabled: e.target.checked })}
                className="rounded border-slate-300 text-sky-600"
              />
              <span>Trailing Stop Dinámico + Break-Even automático activo</span>
            </label>

            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Guardar Parámetros de Riesgo
            </button>
          </div>
        </form>

        {/* Platform-Wide 2FA TOTP Security Console */}
        <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-sky-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Autenticación de Dos Factores (2FA TOTP)
              </h2>
            </div>
            <span
              className={`text-xs font-mono font-semibold ${
                securityStatus.twoFactorEnabled ? 'text-emerald-500' : 'text-amber-500'
              }`}
            >
              {securityStatus.twoFactorEnabled ? '2FA ACTIVO' : '2FA PENDIENTE'}
            </span>
          </div>

          {authMsg && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-600 dark:text-sky-300">
              {authMsg}
            </div>
          )}

          {!securityStatus.isAuthenticated ? (
            !securityStatus.passcodeConfigured ? (
              <form onSubmit={handleClaim} className="space-y-3 text-xs">
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  Configure su clave de operador inicial para proteger la ejecución manual, los cambios de riesgo, las llaves de bróker y habilitar 2FA TOTP.
                </p>
                <input
                  type="email"
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                  placeholder="Correo de operador"
                  required
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
                />
                <input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Crear clave maestra (mín. 6 caracteres)"
                  minLength={6}
                  required
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
                >
                  Registrar Operador y Desbloquear
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-3 text-xs">
                <p className="text-slate-600 dark:text-slate-300">
                  Inicie sesión como operador (<strong>{securityStatus.operatorEmail}</strong>) para autorizar cambios y operaciones.
                </p>
                <input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Clave de operador"
                  required
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
                />
                {(needs2faInLogin || securityStatus.twoFactorEnabled) && (
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={loginTotp}
                    onChange={(e) => setLoginTotp(e.target.value)}
                    placeholder="Código 2FA de 6 dígitos (Google Authenticator / Authy)"
                    className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
                  />
                )}
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
                >
                  Iniciar Sesión Segura
                </button>
              </form>
            )
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-[#0B111A] px-3 py-2">
                <div>
                  <div className="font-medium text-slate-900 dark:text-white">{securityStatus.operatorEmail}</div>
                  <div className="text-slate-500 dark:text-slate-400">
                    Sesión Bearer verificada {securityStatus.twoFactorVerifiedInSession ? '· 2FA confirmado' : ''}
                  </div>
                </div>
                <button
                  onClick={handleLogout}
                  className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200/40 cursor-pointer"
                >
                  Cerrar sesión
                </button>
              </div>

              {!securityStatus.twoFactorEnabled && !enrollData && (
                <button
                  onClick={handleBegin2fa}
                  className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Activar 2FA TOTP (Código QR)
                </button>
              )}

              {enrollData && (
                <form onSubmit={handleConfirm2fa} className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex flex-col sm:flex-row items-center gap-3">
                    <img
                      src={enrollData.qrDataUrl}
                      alt="Código QR 2FA TOTP para FOREX AI PRO"
                      className="w-28 h-28 rounded-lg border border-slate-200 bg-white p-1 shrink-0"
                    />
                    <div className="space-y-1.5 min-w-0">
                      <p className="text-slate-600 dark:text-slate-300">
                        Escanee este código QR con Google Authenticator o Authy, o ingrese la clave manual:
                      </p>
                      <div className="font-mono text-[11px] break-all bg-slate-100 dark:bg-[#0B111A] px-2 py-1 rounded text-slate-800 dark:text-slate-200">
                        {enrollData.secret}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={enrollCode}
                      onChange={(e) => setEnrollCode(e.target.value)}
                      placeholder="Código TOTP de 6 dígitos"
                      required
                      className="flex-1 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-1.5 text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                    >
                      Verificar
                    </button>
                  </div>
                </form>
              )}

              {securityStatus.twoFactorEnabled && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">Bloqueo Global con 2FA</div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Exigir 2FA para acceder a toda la plataforma
                    </div>
                  </div>
                  <button
                    onClick={handleTogglePlatformLock}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      securityStatus.fullPlatformLock
                        ? 'bg-emerald-600 text-white'
                        : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {securityStatus.fullPlatformLock ? 'Activado' : 'Activar Bloqueo'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 2A: Conector Directo MetaTrader 5 (Tiempo Real con su Bróker) */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Radio className={`w-4 h-4 ${overview.mt5Bridge?.connected ? 'text-emerald-500' : 'text-sky-500'}`} />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Conector Directo MetaTrader 5 (Tiempo Real Exacto de su Bróker)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sincronice Bid/Ask, Spread, Velas M15 y Balance directamente desde la terminal de su bróker MT5 hacia esta app
              </p>
            </div>
          </div>
          <div className="font-mono text-xs font-semibold tabular-nums">
            <span className={overview.mt5Bridge?.connected ? 'text-emerald-500' : 'text-amber-500'}>
              {overview.mt5Bridge?.connected
                ? `MT5 EN VIVO · ${overview.mt5Bridge.ticksReceived} ticks`
                : 'ESPERANDO CONEXIÓN MT5 (Usando Swissquote BBO Real)'}
            </span>
          </div>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {/* Live MT5 Telemetry Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
              <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Servidor Bróker MT5</div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                {overview.mt5Bridge?.brokerServer ?? 'Sin enlazar'}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
              <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Último Bid / Ask MT5</div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {overview.mt5Bridge?.lastBid && overview.mt5Bridge?.lastAsk
                  ? `${overview.mt5Bridge.lastBid.toFixed(5)} / ${overview.mt5Bridge.lastAsk.toFixed(5)}`
                  : '—'}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
              <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Balance / Equidad MT5</div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {overview.mt5Bridge?.accountBalanceUsd !== null && overview.mt5Bridge?.accountBalanceUsd !== undefined
                  ? `$${overview.mt5Bridge.accountBalanceUsd.toFixed(2)} / $${(overview.mt5Bridge.accountEquityUsd ?? overview.mt5Bridge.accountBalanceUsd).toFixed(2)}`
                  : '—'}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
              <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Nivel Margen / Cuenta</div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {overview.mt5Bridge?.marginLevelPct
                  ? `${overview.mt5Bridge.marginLevelPct.toFixed(0)}% (${overview.mt5Bridge.accountLoginMasked ?? 'MT5'})`
                  : overview.mt5Bridge?.accountLoginMasked ?? '—'}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] p-3 text-slate-600 dark:text-slate-300 leading-relaxed">
            <strong>Sobre MetaTrader 5 en iPhone:</strong> Apple iOS no permite que la app móvil de MT5 ejecute robots ni abra conexiones salientes directas. Para operar con las cotizaciones 100% idénticas a su iPhone, abra la <strong>misma cuenta de su bróker en MetaTrader 5 de escritorio (Windows/Mac/VPS)</strong> y cargue el Asesor Experto <code>ForexAIPro_MT5_Bridge.mq5</code> o el script Python de abajo. Al instante, las cotizaciones, spread y balance de su bróker aparecerán aquí y en su iPhone sincronizados.
          </div>

          {mt5CopyFeedback && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-sky-600 dark:text-sky-300">
              {mt5CopyFeedback}
            </div>
          )}

          {!mt5Config ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-amber-700 dark:text-amber-300">
              Inicie sesión como operador arriba en <strong>Autenticación de Dos Factores</strong> para revelar su URL privada de recepción, generar/rotar el Token MT5 y descargar el conector <code>ForexAIPro_MT5_Bridge.mq5</code>.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-slate-500 dark:text-slate-400 block">1. URL Endpoint para permitir en MT5 WebRequest</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={mt5Config.endpointUrl}
                      className="flex-1 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyText(mt5Config.endpointUrl, 'URL Endpoint')}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copiar
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-slate-500 dark:text-slate-400 block">2. Token Secreto del Puente (Header X-MT5-Token)</span>
                  <div className="flex items-center gap-2">
                    <input
                      type={showMt5Token ? 'text' : 'password'}
                      readOnly
                      value={mt5Config.token}
                      className="flex-1 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMt5Token((s) => !s)}
                      aria-label="Mostrar u ocultar token MT5"
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {showMt5Token ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyText(mt5Config.token, 'Token MT5')}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copiar
                    </button>
                    <button
                      type="button"
                      onClick={handleRotateMt5Token}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Rotar
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B111A] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setMt5Tab('mql5')}
                    className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                      mt5Tab === 'mql5'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Asesor Experto MQL5 (.mq5)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMt5Tab('python')}
                    className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                      mt5Tab === 'python'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Script Python MT5 (.py)
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText(
                        mt5Tab === 'mql5' ? mt5Config.mql5Code : mt5Config.pythonCode,
                        mt5Tab === 'mql5' ? 'Código MQL5' : 'Script Python'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copiar Código
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadFile(
                        mt5Tab === 'mql5' ? 'ForexAIPro_MT5_Bridge.mq5' : 'mt5_bridge.py',
                        mt5Tab === 'mql5' ? mt5Config.mql5Code : mt5Config.pythonCode
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Descargar {mt5Tab === 'mql5' ? 'ForexAIPro_MT5_Bridge.mq5' : 'mt5_bridge.py'}
                  </button>
                </div>
              </div>

              {mt5Tab === 'mql5' ? (
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  <strong>Instalación en MetaTrader 5 (3 pasos):</strong> 1) En MT5 vaya a <em>Herramientas → Opciones → Asesores Expertos</em>, marque <em>Permitir WebRequest para las URLs listadas</em> y agregue la URL de arriba. 2) Guarde el archivo en <code>MQL5/Experts/ForexAIPro_MT5_Bridge.mq5</code> y pulse <em>Compilar (F7)</em> en MetaEditor. 3) Arrástrelo al gráfico de <strong>EURUSD</strong>.
                </div>
              ) : (
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  <strong>Instalación rápida en Windows PC/VPS:</strong> Con MetaTrader 5 abierto en su sesión, ejecute <code>pip install MetaTrader5 requests</code> y luego <code>python mt5_bridge.py</code>.
                </div>
              )}

              <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-3 font-mono text-[11px] leading-relaxed">
                {mt5Tab === 'mql5' ? mt5Config.mql5Code : mt5Config.pythonCode}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Multi-Broker Fast API Gateway */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Pasarela Multi-Bróker (API de Baja Latencia)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Conecte MetaTrader 5 Bridge VPS, OANDA v20, Interactive Brokers, cTrader o Pepperstone FIX
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="lg:col-span-7 divide-y divide-slate-100 dark:divide-slate-800">
            {overview.brokers.map((b) => (
              <div key={b.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">{b.name}</span>
                    <span className="text-slate-400 font-mono">{b.protocol}</span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 font-mono mt-0.5 truncate">
                    {b.accountIdMasked} · {b.endpoint}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                  <span
                    className={`font-semibold ${
                      b.status === 'CONECTADO'
                        ? 'text-emerald-500'
                        : b.status === 'STANDBY'
                        ? 'text-sky-500'
                        : 'text-slate-400'
                    }`}
                  >
                    {b.status} {b.latencyMs > 0 ? `(${b.latencyMs}ms)` : ''}
                  </span>
                  <button
                    onClick={() => handlePingBroker(b.id)}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Ping
                  </button>
                  <button
                    onClick={() => {
                      setSelectedBrokerId(b.id);
                      setBrokerEndpoint(b.endpoint);
                    }}
                    className="px-2.5 py-1 rounded bg-slate-900 dark:bg-slate-700 text-white cursor-pointer"
                  >
                    Configurar
                  </button>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleConnectBroker} className="lg:col-span-5 p-4 space-y-3 text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              Vincular Bróker Seleccionado ({overview.brokers.find((x) => x.id === selectedBrokerId)?.name})
            </div>
            {brokerMsg && (
              <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-sky-600 dark:text-sky-300">
                {brokerMsg}
              </div>
            )}
            <input
              type="text"
              value={brokerAccount}
              onChange={(e) => setBrokerAccount(e.target.value)}
              placeholder="ID de Cuenta Demo / Bridge (ej. 101-004-8412)"
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
            />
            <input
              type="password"
              value={brokerKey}
              onChange={(e) => setBrokerKey(e.target.value)}
              placeholder="Token API / Secret del Bróker (solo servidor)"
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={brokerEndpoint}
              onChange={(e) => setBrokerEndpoint(e.target.value)}
              placeholder="Endpoint REST/WSS del bróker o VPS MT5"
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
            >
              Activar Bróker Seleccionado
            </button>
          </form>
        </div>
      </div>

      {/* Row 3: Immutable Cryptographic Audit Log */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Registro de Auditoría Inmutable (Cadena SHA-256)
              </h2>
              {chainValid && (
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {chainValid.valid ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Integridad verificada · {chainValid.checkedCount} eventos encadenados</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                      <span>Discrepancia detectada en cadena</span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={auditCategory}
              onChange={(e) => setAuditCategory(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="TODAS">Todas las categorías</option>
              <option value="SENAL">Señales</option>
              <option value="ABSTENCION">Abstenciones</option>
              <option value="EJECUCION">Ejecución</option>
              <option value="GUARDIAN">AI Risk Guardian</option>
              <option value="RIESGO">Riesgo y Drawdown</option>
              <option value="BROKER">Bróker</option>
              <option value="SEGURIDAD_2FA">Seguridad 2FA</option>
              <option value="LABORATORIO">Laboratorio</option>
            </select>

            <a
              href="/api/audit/export"
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar CSV
            </a>
          </div>
        </div>

        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="text-left px-4 py-2.5 font-medium">Hora</th>
                <th className="text-left px-3 py-2.5 font-medium">Categoría</th>
                <th className="text-left px-3 py-2.5 font-medium">Acción</th>
                <th className="text-left px-3 py-2.5 font-medium">Actor</th>
                <th className="text-left px-3 py-2.5 font-medium">Detalles</th>
                <th className="text-right px-4 py-2.5 font-medium">Hash SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {auditLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="px-4 py-2 text-slate-500 whitespace-nowrap">
                    {new Date(log.timestamp).toLocaleTimeString('es-ES', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </td>
                  <td className="px-3 py-2 font-semibold text-sky-500 whitespace-nowrap">{log.category}</td>
                  <td className="px-3 py-2 font-sans font-medium text-slate-900 dark:text-slate-100">{log.action}</td>
                  <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{log.actor}</td>
                  <td className="px-3 py-2 font-sans text-slate-600 dark:text-slate-300 max-w-md">{log.details}</td>
                  <td className="px-4 py-2 text-right text-slate-400">{log.hash.slice(0, 12)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Row 4: 12-Table Relational Quant Database + Supabase RLS Schema */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Base de Datos Cuantitativa (12 Tablas Relacionales · UTC + RLS)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Persistencia estructurada en servidor y esquema SQL listo para Supabase PostgreSQL con Row Level Security
              </p>
            </div>
          </div>

          <a
            href="/api/quant/schema.sql"
            className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Descargar SQL Supabase (RLS)
          </a>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="lg:col-span-5 divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {overview.databaseTables.map((tbl) => (
              <button
                key={tbl.name}
                type="button"
                onClick={() => setSelectedTable(tbl.name)}
                className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                  selectedTable === tbl.name
                    ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/30 text-slate-700 dark:text-slate-300'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-mono font-semibold truncate">{tbl.name}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{tbl.purpose}</div>
                </div>
                <span className="font-mono font-bold tabular-nums shrink-0">{tbl.rowCount}</span>
              </button>
            ))}
          </div>

          <div className="lg:col-span-7 p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                Vista previa: {selectedTable} ({tableRows.length} registros recientes)
              </span>
              <button
                type="button"
                onClick={() => void loadTableRows(selectedTable)}
                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] cursor-pointer"
              >
                Actualizar
              </button>
            </div>
            <pre className="max-h-64 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-3 font-mono text-[11px] leading-relaxed">
              {tableRows.length > 0
                ? JSON.stringify(tableRows.slice(0, 8), null, 2)
                : `Sin registros aún en ${selectedTable}. Se poblará automáticamente conforme operen ticks, backtests o Risk Guardian.`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
