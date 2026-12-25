import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Globe,
  Megaphone,
  PauseCircle,
  PlayCircle,
  Radio,
  Save,
  Search,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  SCHEMA_LIMITS,
  type BroadcastCategory,
  type BroadcastNoticeRecord,
  type PlaybackErrorLogRecord,
  type WorkspaceBranding,
} from '../types';
import { auth } from '../lib/firebase';
import { testStreamUrlAdmin, type StreamProbeResult } from '../lib/streamingEnterprise';

export interface EnterpriseSettingsDraft {
  backupDnsUrls: string;
  maxConcurrentScreens: number;
  expiryReminderDays: number;
  supportQrUrl: string;
  termsUrl: string;
  privacyUrl: string;
  officialSiteUrl: string;
  streamProxyEnabled: boolean;
  streamTokenTtlMinutes: number;
  parentalControlEnabled: boolean;
}

export interface BroadcastNoticeDraft {
  title: string;
  body: string;
  category: BroadcastCategory;
  pushToBanner: boolean;
}

interface StreamingEnterpriseViewProps {
  branding: WorkspaceBranding;
  broadcasts: BroadcastNoticeRecord[];
  playbackErrorLogs: PlaybackErrorLogRecord[];
  onSaveSettings: (draft: EnterpriseSettingsDraft) => Promise<void>;
  onSendBroadcast: (draft: BroadcastNoticeDraft) => Promise<void>;
  onToggleBroadcast: (id: string, active: boolean) => Promise<void>;
  onDeleteBroadcast: (id: string) => Promise<void>;
  onDeleteErrorLog: (id: string) => Promise<void>;
  onClearErrorLogs: () => Promise<void>;
}

type EnterpriseTab = 'settings' | 'broadcasts' | 'diagnostics';

const CATEGORY_LABELS: Record<BroadcastCategory, string> = {
  notice: 'Aviso',
  maintenance: 'Manutenção',
  news: 'Novidade',
  billing: 'Cobrança',
};

const CATEGORY_TONES: Record<BroadcastCategory, string> = {
  notice: 'text-sky-300 border-sky-400/25 bg-sky-500/10',
  maintenance: 'text-amber-300 border-amber-400/25 bg-amber-500/10',
  news: 'text-emerald-300 border-emerald-400/25 bg-emerald-500/10',
  billing: 'text-rose-300 border-rose-400/25 bg-rose-500/10',
};

export function StreamingEnterpriseView({
  branding,
  broadcasts,
  playbackErrorLogs,
  onSaveSettings,
  onSendBroadcast,
  onToggleBroadcast,
  onDeleteBroadcast,
  onDeleteErrorLog,
  onClearErrorLogs,
}: StreamingEnterpriseViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const [tab, setTab] = useState<EnterpriseTab>('settings');

  // Enterprise settings draft
  const [draft, setDraft] = useState<EnterpriseSettingsDraft>(() => ({
    backupDnsUrls: branding.backupDnsUrls ?? '',
    maxConcurrentScreens: branding.maxConcurrentScreens ?? 1,
    expiryReminderDays: branding.expiryReminderDays ?? 5,
    supportQrUrl: branding.supportQrUrl ?? '',
    termsUrl: branding.termsUrl ?? '',
    privacyUrl: branding.privacyUrl ?? '',
    officialSiteUrl: branding.officialSiteUrl ?? '',
    streamProxyEnabled: Boolean(branding.streamProxyEnabled),
    streamTokenTtlMinutes: branding.streamTokenTtlMinutes ?? 120,
    parentalControlEnabled: branding.parentalControlEnabled !== false,
  }));
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Broadcast draft
  const [bTitle, setBTitle] = useState('');
  const [bBody, setBBody] = useState('');
  const [bCategory, setBCategory] = useState<BroadcastCategory>('notice');
  const [bPushBanner, setBPushBanner] = useState(true);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [broadcastMsg, setBroadcastMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Diagnostics & URL probe
  const [probeUrl, setProbeUrl] = useState(branding.globalDnsUrl || '');
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<StreamProbeResult | null>(null);
  const [logSearch, setLogSearch] = useState('');
  const [logPlatform, setLogPlatform] = useState<'all' | 'android' | 'web'>('all');
  const [clearingLogs, setClearingLogs] = useState(false);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return playbackErrorLogs.filter((log) => {
      if (logPlatform !== 'all' && log.platform !== logPlatform) return false;
      if (!q) return true;
      return (
        log.channelTitle.toLowerCase().includes(q) ||
        log.streamHost.toLowerCase().includes(q) ||
        log.macAddress.toLowerCase().includes(q) ||
        log.errorCode.toLowerCase().includes(q) ||
        log.errorMessage.toLowerCase().includes(q)
      );
    });
  }, [playbackErrorLogs, logPlatform, logSearch]);

  const errorMetrics = useMemo(() => {
    const channels = new Set<string>();
    const devices = new Set<string>();
    for (const log of playbackErrorLogs) {
      if (log.channelTitle) channels.add(log.channelTitle);
      if (log.macAddress) devices.add(log.macAddress);
    }
    return {
      total: playbackErrorLogs.length,
      channels: channels.size,
      devices: devices.size,
    };
  }, [playbackErrorLogs]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      await onSaveSettings(draft);
      setSettingsMsg({
        kind: 'ok',
        text: 'Configurações empresariais salvas e sincronizadas com os aplicativos.',
      });
    } catch (err) {
      setSettingsMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Falha ao salvar configurações.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingBroadcast(true);
    setBroadcastMsg(null);
    try {
      await onSendBroadcast({
        title: bTitle,
        body: bBody,
        category: bCategory,
        pushToBanner: bPushBanner,
      });
      setBTitle('');
      setBBody('');
      setBroadcastMsg({
        kind: 'ok',
        text: 'Aviso publicado e enviado para os dispositivos.',
      });
    } catch (err) {
      setBroadcastMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Não foi possível enviar o aviso.',
      });
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = probeUrl.trim();
    if (!clean) return;
    setProbing(true);
    setProbeResult(null);
    try {
      const token = (await auth.currentUser?.getIdToken()) || '';
      if (!token) {
        setProbeResult({
          ok: false,
          status: 401,
          latencyMs: 0,
          contentType: '',
          error: 'Sessão expirada. Faça login novamente.',
        });
        return;
      }
      const res = await testStreamUrlAdmin(token, clean);
      setProbeResult(res);
    } catch {
      setProbeResult({
        ok: false,
        status: 0,
        latencyMs: 0,
        contentType: '',
        error: 'Não foi possível contatar o servidor de diagnóstico.',
      });
    } finally {
      setProbing(false);
    }
  };

  const formatTimestamp = (ms?: number) => {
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
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-sky-400/15 pb-5">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Operação & Streaming
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Redundância de DNS, limite de telas, tokens assinados, avisos em massa e diagnóstico de falhas.
          </p>
        </div>

        <div className="inline-flex bg-[#0A101D] border border-sky-400/15 rounded-xl p-1 gap-1 self-start sm:self-auto">
          {(
            [
              { key: 'settings', label: 'Configurações', icon: Radio },
              { key: 'broadcasts', label: 'Avisos & Campanhas', icon: Megaphone },
              { key: 'diagnostics', label: 'Diagnóstico', icon: Activity },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-sky-500/15 text-white border border-sky-400/30'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" style={active ? { color: accent.text } : undefined} />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {tab === 'settings' && (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Failover & Concurrent Screens */}
            <section className="bg-[#0B1220] border border-sky-400/15 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2.5 border-b border-white/[0.06] pb-3">
                <Globe className="w-4 h-4" style={{ color: accent.text }} />
                <h2 className="font-display text-base font-semibold text-white">
                  Redundância de DNS & Telas
                </h2>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300" htmlFor="backup-dns">
                  DNS reserva / Failover automático (um por linha)
                </label>
                <textarea
                  id="backup-dns"
                  rows={3}
                  maxLength={SCHEMA_LIMITS.BACKUP_DNS_URLS_MAX}
                  value={draft.backupDnsUrls}
                  onChange={(e) => setDraft((prev) => ({ ...prev, backupDnsUrls: e.target.value }))}
                  placeholder={'https://dns2.seudominio.com\nhttps://dns3.seudominio.com'}
                  className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600"
                />
                <p className="text-[11px] text-slate-500">
                  Se o servidor principal cair, o player web e o ExoPlayer nativo tentam automaticamente os endereços reserva na ordem.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300" htmlFor="max-screens">
                    Telas simultâneas por MAC
                  </label>
                  <input
                    id="max-screens"
                    type="number"
                    min={1}
                    max={10}
                    value={draft.maxConcurrentScreens}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        maxConcurrentScreens: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-sm font-mono tabular-nums text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300" htmlFor="expiry-reminder">
                    Aviso de vencimento (dias)
                  </label>
                  <input
                    id="expiry-reminder"
                    type="number"
                    min={0}
                    max={30}
                    value={draft.expiryReminderDays}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        expiryReminderDays: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-sm font-mono tabular-nums text-white"
                  />
                </div>
              </div>

              <label className="flex items-start gap-3 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.parentalControlEnabled}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, parentalControlEnabled: e.target.checked }))
                  }
                  className="mt-0.5 rounded border-white/20 bg-[#050912]"
                />
                <span>
                  <span className="block text-xs font-semibold text-white">
                    Habilitar perfis e controle parental por PIN na TV
                  </span>
                  <span className="block text-[11px] text-slate-500">
                    Permite criar perfil Kids e bloquear categorias adultas (+18) com PIN salvo em hash seguro.
                  </span>
                </span>
              </label>
            </section>

            {/* Stream Proxy & Legal Links */}
            <section className="bg-[#0B1220] border border-sky-400/15 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2.5 border-b border-white/[0.06] pb-3">
                <ShieldCheck className="w-4 h-4" style={{ color: accent.text }} />
                <h2 className="font-display text-base font-semibold text-white">
                  Proteção de Streams & Central Legal
                </h2>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-[#050912] border border-white/[0.06] p-3.5">
                <label className="flex items-start gap-3 cursor-pointer flex-1">
                  <input
                    type="checkbox"
                    checked={draft.streamProxyEnabled}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, streamProxyEnabled: e.target.checked }))
                    }
                    className="mt-0.5 rounded border-white/20 bg-[#050912]"
                  />
                  <span>
                    <span className="block text-xs font-semibold text-white">
                      Tokens temporários no proxy de stream
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Gera links assinados com validade curta para ocultar credenciais originais no player.
                    </span>
                  </span>
                </label>

                <div className="w-28 shrink-0">
                  <label className="block text-[10px] text-slate-400 mb-1" htmlFor="token-ttl">
                    Validade (min)
                  </label>
                  <input
                    id="token-ttl"
                    type="number"
                    min={10}
                    max={720}
                    value={draft.streamTokenTtlMinutes}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        streamTokenTtlMinutes: Math.max(
                          10,
                          Math.min(720, Number(e.target.value) || 120),
                        ),
                      }))
                    }
                    className="w-full rounded-md bg-[#0B1220] border border-white/10 px-2.5 py-1.5 text-xs font-mono tabular-nums text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300" htmlFor="support-qr">
                    URL do QR Code de suporte
                  </label>
                  <input
                    id="support-qr"
                    type="url"
                    maxLength={SCHEMA_LIMITS.LEGAL_URL_MAX}
                    value={draft.supportQrUrl}
                    onChange={(e) => setDraft((prev) => ({ ...prev, supportQrUrl: e.target.value }))}
                    placeholder="https://wa.me/5511999999999"
                    className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300" htmlFor="official-site">
                    Site oficial
                  </label>
                  <input
                    id="official-site"
                    type="url"
                    maxLength={SCHEMA_LIMITS.LEGAL_URL_MAX}
                    value={draft.officialSiteUrl}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, officialSiteUrl: e.target.value }))
                    }
                    placeholder="https://seusite.com.br"
                    className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300" htmlFor="terms-url">
                    Termos de uso
                  </label>
                  <input
                    id="terms-url"
                    type="url"
                    maxLength={SCHEMA_LIMITS.LEGAL_URL_MAX}
                    value={draft.termsUrl}
                    onChange={(e) => setDraft((prev) => ({ ...prev, termsUrl: e.target.value }))}
                    placeholder="https://seusite.com.br/termos"
                    className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300" htmlFor="privacy-url">
                    Política de privacidade (LGPD)
                  </label>
                  <input
                    id="privacy-url"
                    type="url"
                    maxLength={SCHEMA_LIMITS.LEGAL_URL_MAX}
                    value={draft.privacyUrl}
                    onChange={(e) => setDraft((prev) => ({ ...prev, privacyUrl: e.target.value }))}
                    placeholder="https://seusite.com.br/privacidade"
                    className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </div>
              </div>
            </section>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-h-[20px]">
              {settingsMsg && (
                <p
                  className={`text-xs font-medium ${
                    settingsMsg.kind === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                  role={settingsMsg.kind === 'err' ? 'alert' : 'status'}
                >
                  {settingsMsg.text}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Save className="w-4 h-4" />
              {savingSettings ? 'Salvando e sincronizando...' : 'Salvar configurações empresariais'}
            </button>
          </div>
        </form>
      )}

      {tab === 'broadcasts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={(e) => void handleBroadcastSubmit(e)}
            className="lg:col-span-5 bg-[#0B1220] border border-sky-400/15 rounded-xl p-5 space-y-4 self-start"
          >
            <div className="flex items-center gap-2.5 border-b border-white/[0.06] pb-3">
              <BellRing className="w-4 h-4" style={{ color: accent.text }} />
              <h2 className="font-display text-base font-semibold text-white">
                Disparar novo comunicado
              </h2>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300" htmlFor="bc-title">
                Título
              </label>
              <input
                id="bc-title"
                type="text"
                required
                maxLength={SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX}
                value={bTitle}
                onChange={(e) => setBTitle(e.target.value)}
                placeholder="Ex.: Manutenção programada hoje às 03h"
                className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs text-white placeholder:text-slate-600"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300" htmlFor="bc-body">
                Mensagem
              </label>
              <textarea
                id="bc-body"
                required
                rows={4}
                maxLength={SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX}
                value={bBody}
                onChange={(e) => setBBody(e.target.value)}
                placeholder="Descreva o aviso que aparecerá no aplicativo do cliente."
                className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs text-white placeholder:text-slate-600"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300" htmlFor="bc-cat">
                Categoria
              </label>
              <select
                id="bc-cat"
                value={bCategory}
                onChange={(e) => setBCategory(e.target.value as BroadcastCategory)}
                className="w-full rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3 py-2 text-xs text-white"
              >
                <option value="notice">Aviso</option>
                <option value="maintenance">Manutenção</option>
                <option value="news">Novidade</option>
                <option value="billing">Cobrança</option>
              </select>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={bPushBanner}
                onChange={(e) => setBPushBanner(e.target.checked)}
                className="rounded border-white/20 bg-[#050912]"
              />
              Exibir também como aviso principal imediato na TV
            </label>

            {broadcastMsg && (
              <p
                className={`text-xs ${
                  broadcastMsg.kind === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {broadcastMsg.text}
              </p>
            )}

            <button
              type="submit"
              disabled={sendingBroadcast}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Send className="w-3.5 h-3.5" />
              {sendingBroadcast ? 'Publicando...' : 'Publicar comunicado'}
            </button>
          </form>

          <section className="lg:col-span-7 bg-[#0B1220] border border-sky-400/15 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
              <h2 className="font-display text-base font-semibold text-white">
                Histórico de comunicados ({broadcasts.length})
              </h2>
            </div>

            {broadcasts.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                Nenhum comunicado enviado ainda.
              </p>
            ) : (
              <div className="space-y-3">
                {broadcasts.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-4 space-y-2 ${
                      item.active
                        ? 'bg-[#050912] border-sky-400/20'
                        : 'bg-[#050912]/60 border-white/[0.06] opacity-70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded border ${CATEGORY_TONES[item.category]}`}
                          >
                            {CATEGORY_LABELS[item.category]}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {formatTimestamp(item.createdAtMs)}
                          </span>
                        </div>
                        <h3 className="text-sm font-semibold text-white">{item.title}</h3>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void onToggleBroadcast(item.id, !item.active)}
                          title={item.active ? 'Pausar comunicado' : 'Reativar comunicado'}
                          className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                        >
                          {item.active ? (
                            <PauseCircle className="w-4 h-4 text-amber-400" />
                          ) : (
                            <PlayCircle className="w-4 h-4 text-emerald-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteBroadcast(item.id)}
                          title="Excluir comunicado"
                          className="p-2 text-slate-400 hover:text-rose-400 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'diagnostics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#0B1220] border border-sky-400/15 rounded-xl p-4">
              <p className="text-xs text-slate-400">Falhas registradas</p>
              <p className="font-display text-2xl font-bold text-white tabular-nums mt-1">
                {errorMetrics.total}
              </p>
            </div>
            <div className="bg-[#0B1220] border border-sky-400/15 rounded-xl p-4">
              <p className="text-xs text-slate-400">Canais / títulos afetados</p>
              <p className="font-display text-2xl font-bold text-amber-300 tabular-nums mt-1">
                {errorMetrics.channels}
              </p>
            </div>
            <div className="bg-[#0B1220] border border-sky-400/15 rounded-xl p-4">
              <p className="text-xs text-slate-400">Dispositivos com reporte</p>
              <p className="font-display text-2xl font-bold text-sky-300 tabular-nums mt-1">
                {errorMetrics.devices}
              </p>
            </div>
          </div>

          <section className="bg-[#0B1220] border border-sky-400/15 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2.5 border-b border-white/[0.06] pb-3">
              <Activity className="w-4 h-4" style={{ color: accent.text }} />
              <h2 className="font-display text-base font-semibold text-white">
                Testador de DNS / Stream ao vivo
              </h2>
            </div>

            <form onSubmit={(e) => void handleProbe(e)} className="flex flex-col sm:flex-row gap-3">
              <input
                type="url"
                required
                value={probeUrl}
                onChange={(e) => setProbeUrl(e.target.value)}
                placeholder="https://servidor.com/live/canal.m3u8"
                className="flex-1 rounded-lg bg-[#050912] border border-white/10 focus:border-sky-400/50 focus:outline-none px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-slate-600"
              />
              <button
                type="submit"
                disabled={probing}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer shrink-0"
                style={{ backgroundColor: accent.primary }}
              >
                <Activity className={`w-4 h-4 ${probing ? 'animate-pulse' : ''}`} />
                {probing ? 'Testando...' : 'Testar servidor'}
              </button>
            </form>

            {probeResult && (
              <div
                className={`rounded-lg border p-3.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs ${
                  probeResult.ok
                    ? 'bg-emerald-950/35 border-emerald-500/30 text-emerald-200'
                    : 'bg-rose-950/35 border-rose-500/30 text-rose-200'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  {probeResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-400" />
                  )}
                  {probeResult.ok ? 'Online' : 'Falha'}
                </span>
                <span className="font-mono tabular-nums">HTTP {probeResult.status || '—'}</span>
                <span className="font-mono tabular-nums">{probeResult.latencyMs} ms</span>
                {probeResult.contentType && (
                  <span className="text-slate-300">{probeResult.contentType}</span>
                )}
                {probeResult.error && <span>{probeResult.error}</span>}
              </div>
            )}
          </section>

          <section className="bg-[#0B1220] border border-sky-400/15 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-1 items-center gap-2.5 max-w-md bg-[#050912] border border-white/10 rounded-lg px-3 py-2">
                <Search className="w-4 h-4 text-slate-500 shrink-0" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filtrar por canal, host, MAC ou código..."
                  className="w-full bg-transparent text-xs text-white focus:outline-none placeholder:text-slate-600"
                />
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={logPlatform}
                  onChange={(e) => setLogPlatform(e.target.value as 'all' | 'android' | 'web')}
                  className="rounded-lg bg-[#050912] border border-white/10 px-3 py-2 text-xs text-white"
                >
                  <option value="all">Todas as plataformas</option>
                  <option value="android">Android / TV Box</option>
                  <option value="web">Web Player</option>
                </select>
                {playbackErrorLogs.length > 0 && (
                  <button
                    type="button"
                    disabled={clearingLogs}
                    onClick={() => {
                      setClearingLogs(true);
                      void onClearErrorLogs().finally(() => setClearingLogs(false));
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Limpar tudo
                  </button>
                )}
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="text-sm text-slate-500 py-10 text-center">
                Nenhuma falha de reprodução encontrada.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#050912] text-slate-400 border-b border-white/[0.06]">
                    <tr>
                      <th className="py-3 px-4 font-medium">Quando</th>
                      <th className="py-3 px-4 font-medium">Canal / Título</th>
                      <th className="py-3 px-4 font-medium">Servidor</th>
                      <th className="py-3 px-4 font-medium">MAC</th>
                      <th className="py-3 px-4 font-medium">Plataforma</th>
                      <th className="py-3 px-4 font-medium">Erro</th>
                      <th className="py-3 px-4 font-medium text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                          {formatTimestamp(log.createdAtMs)}
                        </td>
                        <td className="py-3 px-4 text-white font-medium max-w-[200px] truncate">
                          {log.channelTitle}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-300 max-w-[180px] truncate">
                          {log.streamHost}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap tabular-nums">
                          {log.macAddress}
                        </td>
                        <td className="py-3 px-4 text-slate-300 uppercase whitespace-nowrap">
                          {log.platform}
                        </td>
                        <td className="py-3 px-4 max-w-[260px]">
                          <span className="font-mono text-rose-300 mr-1.5">{log.errorCode}</span>
                          <span className="text-slate-400 truncate block">{log.errorMessage}</span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => void onDeleteErrorLog(log.id)}
                            aria-label="Excluir log"
                            className="p-1.5 text-slate-500 hover:text-rose-400 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
