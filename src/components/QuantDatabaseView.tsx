import React, { useCallback, useEffect, useState } from 'react';
import { Database, Download, RefreshCw } from 'lucide-react';
import type { QuantSchemaTableStats } from '../types/forex';

interface QuantDatabaseViewProps {
  tables: QuantSchemaTableStats[];
}

export const QuantDatabaseView: React.FC<QuantDatabaseViewProps> = ({ tables }) => {
  const [selectedTable, setSelectedTable] = useState<string>('trading_signals');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);

  const loadTable = useCallback(async (tableName: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/quant/db/table?name=${encodeURIComponent(tableName)}`);
      if (res.ok) {
        const data = await res.json();
        setRows(Array.isArray(data.rows) ? data.rows : []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTable(selectedTable);
  }, [selectedTable, loadTable]);

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="space-y-6">
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Database className="w-5 h-5 text-sky-500 shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Base de Datos Cuantitativa Estructurada ({tables.length} Tablas en Tiempo Real)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Almacenamiento tipado en UTC estricto con respaldo JSON local y exportación DDL PostgreSQL / Supabase con Row Level Security (RLS)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => loadTable(selectedTable)}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refrescar Tabla
          </button>
          <a
            href="/api/quant/schema.sql"
            download="forex_ai_quant_supabase_rls.sql"
            className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Descargar SQL Supabase + RLS
          </a>
        </div>
      </div>

      {/* Table Selector Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {tables.map((t) => {
          const active = selectedTable === t.name;
          return (
            <button
              key={t.name}
              type="button"
              onClick={() => setSelectedTable(t.name)}
              className={`text-left border rounded-xl p-3 transition-colors cursor-pointer ${
                active
                  ? 'border-sky-500 bg-sky-500/10'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1724] hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate">{t.name}</span>
                <span className="font-mono text-xs font-bold tabular-nums text-sky-500">{t.rowCount}</span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1" title={t.purpose}>
                {t.purpose}
              </div>
            </button>
          );
        })}
      </div>

      {/* Live Rows Inspector */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <span className="font-mono font-bold text-slate-900 dark:text-white">
            SELECT * FROM {selectedTable} LIMIT 25
          </span>
          <span className="font-mono text-slate-400">{rows.length} registros mostrados</span>
        </div>

        <div className="overflow-x-auto">
          {rows.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Esta tabla aún no tiene registros en la sesión actual. Conforme el sistema sincronice fuentes, ticks o ejecuciones reales, los registros aparecerán aquí.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] text-slate-500 dark:text-slate-400 font-mono">
                  {columns.map((col) => (
                    <th key={col} className="text-left px-3 py-2 font-medium whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {rows.map((r, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    {columns.map((col) => {
                      const val = r[col];
                      const display =
                        val === null || val === undefined
                          ? '—'
                          : typeof val === 'object'
                          ? JSON.stringify(val)
                          : String(val);
                      return (
                        <td
                          key={col}
                          className="px-3 py-2 text-slate-700 dark:text-slate-300 max-w-[260px] truncate"
                          title={display}
                        >
                          {display}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
