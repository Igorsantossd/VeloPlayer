import { useMemo, useState } from 'react';
import {
  Ban,
  Globe,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  SCHEMA_LIMITS,
  type DeviceAccessLogRecord,
  type IpRuleAction,
  type IpRuleRecord,
  type IpRuleType,
  type WorkspaceBranding,
} from '../types';
import type { IpRuleDraft } from '../hooks/useWorkspace';
import { sanitizeQuotaMessage } from '../lib/validators';

interface SecurityAccessViewProps {
  branding: WorkspaceBranding;
  ipRules: IpRuleRecord[];
  accessLogs: DeviceAccessLogRecord[];
  onCreateRule: (draft: IpRuleDraft) => Promise<void>;
  onToggleRule: (rule: IpRuleRecord) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onDeleteLog: (logId: string) => Promise<void>;
}

const RULE_TYPE_LABELS: Record<IpRuleType, string> = {
  ip: 'IP exato',
  cidr: 'Faixa CIDR',
  country: 'País (ISO)',
  region: 'Região / Estado',
};

const RULE_PLACEHOLDERS: Record<IpRuleType, string> = {
  ip: 'Ex.: 177.25.10.2',
  cidr: 'Ex.: 177.25.0.0/16',
  country: 'Ex.: US ou PT',
  region: 'Ex.: São Paulo ou Bahia',
};

function formatDateTimePtBr(ts?: { toMillis?: () => number }): string {
  const ms = ts?.toMillis?.();
  if (!ms) return 'Agora';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '—';
  }
}

export function SecurityAccessView({
  branding,
  ipRules,
  accessLogs,
  onCreateRule,
  onToggleRule,
  onDeleteRule,
  onDeleteLog,
}: SecurityAccessViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const [subTab, setSubTab] = useState<'logs' | 'rules'>('logs');
  const [search, setSearch] = useState('');
  const [logFilter, setLogFilter] = useState<'all' | 'allowed' | 'blocked'>('all');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Rule form state
  const [label, setLabel] = useState('');
  const [type, setType] = useState<IpRuleType>('ip');
  const [value, setValue] = useState('');
  const [action, setAction] = useState<IpRuleAction>('block');
  const [notes, setNotes] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  const uniqueMacs = useMemo(() => new Set(accessLogs.map((l) => l.macAddress)).size, [accessLogs]);
  const blockedLogsCount = useMemo(
    () => accessLogs.filter((l) => l.action === 'blocked').length,
    [accessLogs],
  );
  const activeBlocksCount = useMemo(
    () => ipRules.filter((r) => r.enabled && r.action === 'block').length,
    [ipRules],
  );

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accessLogs.filter((log) => {
      if (logFilter !== 'all' && log.action !== logFilter) return false;
      if (!q) return true;
      return (
        log.macAddress.toLowerCase().includes(q) ||
        log.ip.toLowerCase().includes(q) ||
        log.country.toLowerCase().includes(q) ||
        log.region.toLowerCase().includes(q) ||
        log.city.toLowerCase().includes(q) ||
        log.isp.toLowerCase().includes(q)
      );
    });
  }, [accessLogs, search, logFilter]);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setFeedback('');
    setSavingRule(true);
    try {
      await onCreateRule({
        label,
        type,
        value,
        action,
        enabled: true,
        notes,
      });
      setLabel('');
      setValue('');
      setNotes('');
      setFeedback('Regra salva e sincronizada automaticamente com todos os APKs.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSavingRule(false);
    }
  };

  const quickBlockFromLog = async (log: DeviceAccessLogRecord, blockType: 'ip' | 'region') => {
    setErrorMsg('');
    setFeedback('');
    const targetVal =
      blockType === 'ip'
        ? log.ip
        : (log.region.split('/')[0] || log.city || log.countryCode).trim();
    if (!targetVal || targetVal === 'desconhecido') {
      setErrorMsg('Este registro não possui um IP ou região válida para bloquear.');
      return;
    }
    try {
      await onCreateRule({
        label:
          blockType === 'ip'
            ? `Bloqueio rápido (${log.macAddress.slice(-5)})`
            : `Região ${targetVal}`,
        type: blockType,
        value: targetVal,
        action: 'block',
        enabled: true,
        notes: `Criado a partir do acesso MAC ${log.macAddress}`,
      });
      setFeedback(
        blockType === 'ip'
          ? `IP ${targetVal} bloqueado na rede.`
          : `Região "${targetVal}" bloqueada na rede.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Segurança e Acessos
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Acompanhe cada MAC que acessa a rede e bloqueie IPs, faixas CIDR, países ou regiões.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#121620] border border-[#232A3B] rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'logs' ? 'bg-[#1F2738] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Acessos por MAC
          </button>
          <button
            type="button"
            onClick={() => setSubTab('rules')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'rules' ? 'bg-[#1F2738] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Bloqueio IP / Região
          </button>
        </div>
      </div>

      {/* Metrics row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Acessos registrados', value: accessLogs.length },
          { label: 'MACs distintos', value: uniqueMacs },
          { label: 'Tentativas bloqueadas', value: blockedLogsCount },
          { label: 'Regras de bloqueio ativas', value: activeBlocksCount },
        ].map((item) => (
          <div
            key={item.label}
            className="bg-[#121620] border border-[#232A3B] rounded-xl px-4 py-3.5"
          >
            <p className="text-xs text-slate-400">{item.label}</p>
            <p className="font-mono text-2xl font-bold text-white tabular-nums mt-1">
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {errorMsg && (
        <p className="text-xs text-rose-400" role="alert">
          {errorMsg}
        </p>
      )}
      {feedback && (
        <p className="text-xs text-emerald-400" role="status">
          {feedback}
        </p>
      )}

      {subTab === 'logs' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar por MAC, IP, país, região, cidade ou provedor..."
                className="w-full min-h-[40px] bg-[#121620] border border-[#232A3B] focus:border-slate-500 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#121620] border border-[#232A3B] rounded-lg self-start">
              {(
                [
                  { key: 'all', label: 'Todos' },
                  { key: 'allowed', label: 'Permitidos' },
                  { key: 'blocked', label: 'Bloqueados' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setLogFilter(opt.key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    logFilter === opt.key
                      ? 'bg-[#1F2738] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
            {filteredLogs.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Globe className="w-8 h-8 text-slate-600 mx-auto" />
                <p className="text-sm font-medium text-slate-200">
                  Nenhum acesso registrado ainda
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Assim que qualquer celular ou TV Box abrir o app, o MAC, IP, região, cidade e
                  provedor aparecerão aqui automaticamente.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#232A3B] text-xs font-medium text-slate-400">
                      <th className="px-4 py-3">MAC / Chave</th>
                      <th className="px-4 py-3">IP e Provedor</th>
                      <th className="px-4 py-3">Região</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Data</th>
                      <th className="px-4 py-3 text-right">Ações rápidas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232A3B]/70 text-xs sm:text-sm">
                    {filteredLogs.map((log) => {
                      const place =
                        [log.city, log.region, log.countryCode || log.country]
                          .filter(Boolean)
                          .join(' · ') || 'Local não identificado';
                      return (
                        <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-mono text-white tabular-nums">
                              {log.macAddress}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                              {log.deviceKeyPrefix || '—'} · v{log.appVersion || '1.0.0'}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-mono text-slate-200 tabular-nums">{log.ip}</div>
                            <div className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[180px]">
                              {log.isp || 'Provedor não informado'}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-300">{place}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`text-xs font-medium ${
                                log.action === 'blocked' ? 'text-rose-400' : 'text-emerald-400'
                              }`}
                            >
                              {log.action === 'blocked' ? 'Bloqueado' : 'Permitido'}
                            </span>
                            {log.blockReason && (
                              <div className="text-[11px] text-rose-300/80 mt-0.5">
                                {log.blockReason}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                            {formatDateTimePtBr(log.createdAt)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {log.ip && log.ip !== 'desconhecido' && (
                                <button
                                  type="button"
                                  onClick={() => void quickBlockFromLog(log, 'ip')}
                                  className="px-2.5 py-1.5 text-[11px] font-medium text-rose-300 hover:text-white border border-rose-500/30 hover:bg-rose-600/30 rounded-md whitespace-nowrap cursor-pointer"
                                >
                                  Bloquear IP
                                </button>
                              )}
                              {log.region && (
                                <button
                                  type="button"
                                  onClick={() => void quickBlockFromLog(log, 'region')}
                                  className="px-2.5 py-1.5 text-[11px] font-medium text-amber-300 hover:text-white border border-amber-500/30 hover:bg-amber-600/30 rounded-md whitespace-nowrap cursor-pointer"
                                >
                                  Bloquear região
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void onDeleteLog(log.id)}
                                aria-label="Remover registro"
                                className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'rules' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleAddRule}
            className="xl:col-span-5 bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Nova regra de IP ou região
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Regras ativas são aplicadas imediatamente em todos os dispositivos ao abrir o app.
              </p>
            </div>

            <div>
              <label htmlFor="ip-label" className="block text-xs font-medium text-slate-300 mb-1">
                Descrição
              </label>
              <input
                id="ip-label"
                type="text"
                required
                maxLength={SCHEMA_LIMITS.IP_RULE_LABEL_MAX}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Ex.: Bloquear tráfego externo"
                className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ip-type" className="block text-xs font-medium text-slate-300 mb-1">
                  Tipo
                </label>
                <select
                  id="ip-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as IpRuleType)}
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                >
                  <option value="ip">IP exato</option>
                  <option value="cidr">Faixa CIDR</option>
                  <option value="country">País (ISO 2 letras)</option>
                  <option value="region">Região / Estado</option>
                </select>
              </div>

              <div>
                <label htmlFor="ip-action" className="block text-xs font-medium text-slate-300 mb-1">
                  Ação
                </label>
                <select
                  id="ip-action"
                  value={action}
                  onChange={(e) =>
                    setAction(e.target.value === 'allow' ? 'allow' : 'block')
                  }
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                >
                  <option value="block">Bloquear acesso</option>
                  <option value="allow">Liberar IP (Exceção)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="ip-value" className="block text-xs font-medium text-slate-300 mb-1">
                Valor ({RULE_TYPE_LABELS[type]})
              </label>
              <input
                id="ip-value"
                type="text"
                required
                maxLength={SCHEMA_LIMITS.IP_RULE_VALUE_MAX}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={RULE_PLACEHOLDERS[type]}
                className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ip-notes" className="block text-xs font-medium text-slate-300 mb-1">
                Observações (opcional)
              </label>
              <textarea
                id="ip-notes"
                rows={2}
                maxLength={SCHEMA_LIMITS.NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none resize-none"
              />
            </div>

            <button
              type="submit"
              disabled={savingRule}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Plus className="w-4 h-4" />
              {savingRule ? 'Salvando...' : 'Adicionar regra'}
            </button>
          </form>

          <div className="xl:col-span-7 bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
            {ipRules.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <ShieldCheck className="w-8 h-8 text-slate-600 mx-auto" />
                <p className="text-sm font-medium text-slate-200">
                  Nenhuma regra de bloqueio configurada
                </p>
                <p className="text-xs text-slate-400">
                  Todos os IPs e regiões estão liberados até que você crie uma regra ao lado.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#232A3B]/70">
                {ipRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        {rule.action === 'block' ? (
                          <Ban className="w-4 h-4 text-rose-400 shrink-0" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-emerald-400 shrink-0" />
                        )}
                        <span className="text-sm font-medium text-white truncate">
                          {rule.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <span>{RULE_TYPE_LABELS[rule.type]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-200">{rule.value}</span>
                        <span aria-hidden="true">·</span>
                        <span className={rule.action === 'block' ? 'text-rose-400' : 'text-emerald-400'}>
                          {rule.action === 'block' ? 'Bloqueio' : 'Exceção'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onToggleRule(rule)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          rule.enabled
                            ? 'border-emerald-500/35 text-emerald-300 bg-emerald-500/10'
                            : 'border-[#232A3B] text-slate-400 bg-[#0B0E14]'
                        }`}
                      >
                        {rule.enabled ? 'Ativa' : 'Pausada'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteRule(rule.id)}
                        aria-label={`Excluir regra ${rule.label}`}
                        className="p-2 text-slate-400 hover:text-rose-400 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
