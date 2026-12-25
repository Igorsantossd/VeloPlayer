import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  type BranchRecord,
  type ClientDevice,
  type DevicePresenceRecord,
  type ServerProfile,
  type WorkspaceBranding,
} from '../types';
import {
  formatMinutesPtBr,
  formatTimeAgoPtBr,
  isPresenceOnline,
} from '../lib/deviceSync';
import {
  addDaysToIso,
  formatIsoPtBr,
  generateDeviceKey,
  generateMacAddress,
  getDeviceState,
  getTodayIso,
  normalizeMacInput,
  sanitizeQuotaMessage,
  type ComputedDeviceState,
} from '../lib/validators';
import type { DeviceDraft } from '../hooks/useWorkspace';

interface DevicesViewProps {
  branding: WorkspaceBranding;
  devices: ClientDevice[];
  servers: ServerProfile[];
  branches?: BranchRecord[];
  presenceMap: Map<string, DevicePresenceRecord>;
  loadingPresence: boolean;
  onRefreshPresence: () => Promise<void>;
  onCreate: (draft: DeviceDraft) => Promise<void>;
  onUpdate: (deviceId: string, draft: DeviceDraft) => Promise<void>;
  onRenew: (device: ClientDevice, days: number) => Promise<void>;
  onToggleStatus: (device: ClientDevice) => Promise<void>;
  onDelete: (deviceId: string) => Promise<void>;
  onOpenPix?: (deviceId: string) => void;
}

type FilterKey = 'all' | 'online' | ComputedDeviceState;

const STATE_STYLES: Record<ComputedDeviceState, { label: string; className: string }> = {
  active: { label: 'Ativo', className: 'text-emerald-400' },
  expiring: { label: 'Expirando', className: 'text-amber-400' },
  expired: { label: 'Expirado', className: 'text-rose-400' },
  suspended: { label: 'Suspenso', className: 'text-slate-400' },
};

function makeEmptyDraft(servers: ServerProfile[]): DeviceDraft {
  return {
    macAddress: generateMacAddress(),
    clientName: '',
    deviceKey: generateDeviceKey(),
    serverId: servers[0]?.id ?? '',
    branchId: '',
    playlistUrl: '',
    status: 'active',
    expiresAt: addDaysToIso(getTodayIso(), 30),
    notes: '',
  };
}

export function DevicesView({
  branding,
  devices,
  servers,
  branches = [],
  presenceMap,
  loadingPresence,
  onRefreshPresence,
  onCreate,
  onUpdate,
  onRenew,
  onToggleStatus,
  onDelete,
  onOpenPix,
}: DevicesViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ClientDevice | null>(null);
  const [draft, setDraft] = useState<DeviceDraft>(() => makeEmptyDraft(servers));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ClientDevice | null>(null);

  const serverMap = useMemo(() => new Map(servers.map((s) => [s.id, s])), [servers]);
  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const onlineCount = useMemo(
    () => devices.filter((d) => isPresenceOnline(presenceMap.get(d.id))).length,
    [devices, presenceMap],
  );

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((device) => {
      if (filter === 'online') {
        if (!isPresenceOnline(presenceMap.get(device.id))) return false;
      } else if (filter !== 'all') {
        const state = getDeviceState(device);
        if (state !== filter) return false;
      }
      if (!q) return true;
      return (
        device.clientName.toLowerCase().includes(q) ||
        device.macAddress.toLowerCase().includes(q) ||
        device.deviceKey.toLowerCase().includes(q)
      );
    });
  }, [devices, search, filter, presenceMap]);

  const openCreate = () => {
    setEditing(null);
    setDraft(makeEmptyDraft(servers));
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (device: ClientDevice) => {
    setEditing(device);
    setDraft({
      macAddress: device.macAddress,
      clientName: device.clientName,
      deviceKey: device.deviceKey,
      serverId: device.serverId,
      branchId: device.branchId ?? '',
      playlistUrl: device.playlistUrl,
      status: device.status,
      expiresAt: device.expiresAt,
      notes: device.notes,
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editing) {
        await onUpdate(editing.id, draft);
        setFeedback('Dispositivo atualizado e sincronizado com o APK.');
      } else {
        await onCreate(draft);
        setFeedback('Dispositivo cadastrado e sincronizado com o APK.');
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (device: ClientDevice) => {
    const serverName = serverMap.get(device.serverId)?.name || 'Sem servidor';
    const text = [
      `${branding.appName}`,
      `Cliente: ${device.clientName}`,
      `MAC: ${device.macAddress}`,
      `Chave: ${device.deviceKey}`,
      `Servidor: ${serverName}`,
      device.serverDnsSnapshot ? `DNS: ${device.serverDnsSnapshot}` : '',
      `Validade: ${formatIsoPtBr(device.expiresAt)}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(device.id);
      setTimeout(() => setCopiedId((prev) => (prev === device.id ? null : prev)), 2000);
    } catch {
      setFeedback('Não foi possível copiar automaticamente.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await onDelete(pendingDelete.id);
      setFeedback('Dispositivo removido.');
      setPendingDelete(null);
    } catch (err) {
      setFeedback(sanitizeQuotaMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Dispositivos
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Cadastre o MAC e Chave do APK para vincular marca, DNS, playlist e validade.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void onRefreshPresence()}
            disabled={loadingPresence}
            className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#121620] border border-[#232A3B] hover:border-slate-500 rounded-lg disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingPresence ? 'animate-spin' : ''}`} />
            <span>Atualizar online</span>
            <span className="font-mono text-emerald-400 tabular-nums">{onlineCount}</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            <Plus className="w-4 h-4" />
            Novo dispositivo
          </button>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center justify-between gap-4 px-4 py-2.5 rounded-lg bg-[#121620] border border-[#232A3B] text-xs text-slate-200">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback('')}
            aria-label="Dispensar aviso"
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative w-full lg:max-w-sm">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por cliente, MAC ou chave..."
            className="w-full bg-[#121620] border border-[#232A3B] focus:border-slate-500 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#121620] border border-[#232A3B] rounded-lg overflow-x-auto">
          {(
            [
              ['all', 'Todos'],
              ['online', `Online (${onlineCount})`],
              ['active', 'Ativos'],
              ['expiring', 'Expirando'],
              ['expired', 'Expirados'],
              ['suspended', 'Suspensos'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                filter === key ? 'bg-[#1F2637] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
        {filteredDevices.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-400">
              {devices.length === 0
                ? 'Nenhum dispositivo cadastrado ainda.'
                : 'Nenhum dispositivo encontrado com os filtros atuais.'}
            </p>
            {devices.length === 0 && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                <Plus className="w-3.5 h-3.5" />
                Cadastrar primeiro dispositivo
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile / small-screen card layout */}
            <div className="md:hidden divide-y divide-[#232A3B]">
              {filteredDevices.map((device) => {
                const state = getDeviceState(device);
                const serverName = serverMap.get(device.serverId)?.name;
                const branchName = device.branchId ? branchMap.get(device.branchId)?.name : '';
                const presence = presenceMap.get(device.id);
                const online = isPresenceOnline(presence);
                return (
                  <div key={device.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-sm text-slate-100 truncate">
                          {device.clientName}
                        </p>
                        <p className="text-xs text-slate-400 truncate mt-0.5">
                          {serverName || 'Sem servidor vinculado'}
                          {branchName ? ` · ${branchName}` : ''}
                          {device.resellerId ? ' · Revenda' : ''}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-medium shrink-0 ${STATE_STYLES[state].className}`}
                      >
                        {STATE_STYLES[state].label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-[#0B0E14] border border-[#232A3B] rounded-lg p-3">
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-500">MAC</p>
                        <p className="font-mono text-slate-200 tabular-nums truncate mt-0.5">
                          {device.macAddress}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-500">Chave</p>
                        <p className="font-mono text-slate-200 tabular-nums truncate mt-0.5">
                          {device.deviceKey}
                        </p>
                      </div>
                      <div className="col-span-2 flex items-center justify-between gap-2 pt-1.5 border-t border-[#232A3B]/80">
                        <span className="text-[11px] text-slate-500">Presença</span>
                        <span className="text-right tabular-nums truncate">
                          {online && presence ? (
                            <span className="text-emerald-400 font-medium inline-flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                              Online · {formatMinutesPtBr(presence.sessionMinutes)}
                              {presence.activeChannel ? ` · ${presence.activeChannel}` : ''}
                            </span>
                          ) : presence ? (
                            <span className="text-slate-400">
                              Visto {formatTimeAgoPtBr(presence.lastSeenAtMs)} · ficou {formatMinutesPtBr(presence.sessionMinutes)}
                            </span>
                          ) : (
                            <span className="text-slate-500">Sem atividade ainda</span>
                          )}
                        </span>
                      </div>
                      <div className="col-span-2 flex items-center justify-between gap-2 pt-1.5 border-t border-[#232A3B]/80">
                        <span className="text-[11px] text-slate-500">Validade</span>
                        <span className="font-mono text-slate-300 tabular-nums">
                          {formatIsoPtBr(device.expiresAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onRenew(device, 30)}
                        className="min-h-[40px] px-3 text-xs font-mono text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer"
                      >
                        +30d
                      </button>
                      {onOpenPix && (
                        <button
                          type="button"
                          onClick={() => onOpenPix(device.id)}
                          aria-label="Gerar PIX"
                          className="min-h-[40px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-emerald-300 bg-[#0B0E14] border border-emerald-500/35 hover:border-emerald-400 rounded-lg cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          PIX
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCopy(device)}
                        aria-label="Copiar dados"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-300 bg-[#0B0E14] border border-[#232A3B] rounded-lg cursor-pointer"
                      >
                        {copiedId === device.id ? (
                          <Check className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onToggleStatus(device)}
                        aria-label={device.status === 'active' ? 'Suspender' : 'Reativar'}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-300 bg-[#0B0E14] border border-[#232A3B] rounded-lg cursor-pointer"
                      >
                        {device.status === 'active' ? (
                          <PauseCircle className="w-4 h-4" />
                        ) : (
                          <PlayCircle className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(device)}
                        aria-label="Editar"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-300 bg-[#0B0E14] border border-[#232A3B] rounded-lg cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(device)}
                        aria-label="Excluir"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-300 hover:text-rose-400 bg-[#0B0E14] border border-[#232A3B] rounded-lg cursor-pointer ml-auto"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Tablet / desktop table layout */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse min-w-[720px]">
              <thead>
                <tr className="border-b border-[#232A3B] text-xs font-medium text-slate-400">
                  <th className="py-3 px-4">Cliente</th>
                  <th className="py-3 px-4">MAC / Chave</th>
                  <th className="py-3 px-4">Presença / Tempo</th>
                  <th className="py-3 px-4">Servidor / DNS</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Validade</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232A3B]">
                {filteredDevices.map((device) => {
                  const state = getDeviceState(device);
                  const serverName = serverMap.get(device.serverId)?.name;
                  const branchName = device.branchId ? branchMap.get(device.branchId)?.name : '';
                  const presence = presenceMap.get(device.id);
                  const online = isPresenceOnline(presence);
                  return (
                    <tr key={device.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-100">{device.clientName}</p>
                        {(branchName || device.resellerId || device.notes) && (
                          <p className="text-xs text-slate-500 truncate max-w-[200px]">
                            {[
                              branchName ? `Filial: ${branchName}` : '',
                              device.resellerId ? 'Revenda' : '',
                              device.notes,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums">
                        <p className="text-slate-200">{device.macAddress}</p>
                        <p className="text-slate-500 mt-0.5">{device.deviceKey}</p>
                      </td>
                      <td className="py-3 px-4 text-xs max-w-[220px]">
                        {online && presence ? (
                          <div className="space-y-0.5">
                            <p className="font-semibold text-emerald-400 inline-flex items-center gap-1.5 whitespace-nowrap">
                              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
                              Online · {formatMinutesPtBr(presence.sessionMinutes)}
                            </p>
                            {presence.activeChannel && (
                              <p className="text-[11px] text-slate-400 truncate max-w-[200px]">
                                {presence.activeChannel}
                              </p>
                            )}
                          </div>
                        ) : presence ? (
                          <div className="space-y-0.5 text-slate-400">
                            <p className="whitespace-nowrap">
                              Visto {formatTimeAgoPtBr(presence.lastSeenAtMs)}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                              ficou {formatMinutesPtBr(presence.sessionMinutes)}
                            </p>
                          </div>
                        ) : (
                          <span className="text-slate-500">Sem atividade</span>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-[220px]">
                        <p className="text-slate-200 text-xs font-medium truncate">
                          {serverName || 'Não vinculado'}
                        </p>
                        <p className="text-xs text-slate-500 font-mono truncate mt-0.5">
                          {device.serverDnsSnapshot || '—'}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`text-xs font-medium ${STATE_STYLES[state].className}`}>
                          {STATE_STYLES[state].label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                        {formatIsoPtBr(device.expiresAt)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => void onRenew(device, 30)}
                            title="Renovar +30 dias"
                            className="px-2 py-1 text-xs font-mono text-slate-300 hover:text-white border border-[#232A3B] hover:border-slate-500 rounded cursor-pointer"
                          >
                            +30d
                          </button>
                          {onOpenPix && (
                            <button
                              type="button"
                              onClick={() => onOpenPix(device.id)}
                              title="Gerar PIX automático"
                              aria-label="Gerar PIX automático"
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-300 hover:text-emerald-200 border border-emerald-500/35 hover:border-emerald-400 rounded cursor-pointer"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              PIX
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopy(device)}
                            aria-label="Copiar dados"
                            className="p-1.5 text-slate-400 hover:text-white rounded cursor-pointer"
                          >
                            {copiedId === device.id ? (
                              <Check className="w-4 h-4 text-emerald-400" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void onToggleStatus(device)}
                            aria-label={device.status === 'active' ? 'Suspender' : 'Reativar'}
                            className="p-1.5 text-slate-400 hover:text-white rounded cursor-pointer"
                          >
                            {device.status === 'active' ? (
                              <PauseCircle className="w-4 h-4" />
                            ) : (
                              <PlayCircle className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(device)}
                            aria-label="Editar"
                            className="p-1.5 text-slate-400 hover:text-white rounded cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(device)}
                            aria-label="Excluir"
                            className="p-1.5 text-slate-400 hover:text-rose-400 rounded cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#232A3B]">
              <h2 className="font-display text-base font-semibold text-white">
                {editing ? 'Editar dispositivo' : 'Novo dispositivo'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar"
                className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="dev-client" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome ou identificação do cliente
                </label>
                <input
                  id="dev-client"
                  type="text"
                  required
                  maxLength={80}
                  value={draft.clientName}
                  onChange={(e) => setDraft({ ...draft, clientName: e.target.value })}
                  placeholder="Ex.: Sala Principal / Cliente 01"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="dev-mac" className="block text-xs font-medium text-slate-300 mb-1">
                    Endereço MAC (copie do APK)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="dev-mac"
                      type="text"
                      required
                      maxLength={17}
                      value={draft.macAddress}
                      onChange={(e) =>
                        setDraft({ ...draft, macAddress: normalizeMacInput(e.target.value) })
                      }
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 tabular-nums focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, macAddress: generateMacAddress() })}
                      title="Gerar MAC aleatório"
                      className="px-2.5 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg text-slate-300 cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="dev-key" className="block text-xs font-medium text-slate-300 mb-1">
                    Chave do dispositivo (copie do APK)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="dev-key"
                      type="text"
                      required
                      maxLength={20}
                      value={draft.deviceKey}
                      onChange={(e) =>
                        setDraft({ ...draft, deviceKey: e.target.value.toUpperCase() })
                      }
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 tabular-nums focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, deviceKey: generateDeviceKey() })}
                      title="Gerar nova chave"
                      className="px-2.5 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg text-slate-300 cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="dev-server" className="block text-xs font-medium text-slate-300 mb-1">
                    Servidor / DNS vinculado
                  </label>
                  <select
                    id="dev-server"
                    value={draft.serverId}
                    onChange={(e) => setDraft({ ...draft, serverId: e.target.value })}
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                  >
                    <option value="">Sem servidor vinculado</option>
                    {servers.map((srv) => (
                      <option key={srv.id} value={srv.id}>
                        {srv.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="dev-expiry" className="block text-xs font-medium text-slate-300 mb-1">
                    Data de vencimento
                  </label>
                  <input
                    id="dev-expiry"
                    type="date"
                    required
                    value={draft.expiresAt}
                    onChange={(e) => setDraft({ ...draft, expiresAt: e.target.value })}
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500">Atalho:</span>
                {[30, 90, 180, 365].map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setDraft({ ...draft, expiresAt: addDaysToIso(getTodayIso(), days) })}
                    className="px-2.5 py-1 rounded bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 text-slate-300 font-mono cursor-pointer"
                  >
                    +{days}d
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="dev-playlist" className="block text-xs font-medium text-slate-300 mb-1">
                  URL da lista M3U (opcional — deixe em branco para usar a Lista Global)
                </label>
                <input
                  id="dev-playlist"
                  type="url"
                  maxLength={500}
                  value={draft.playlistUrl}
                  onChange={(e) => setDraft({ ...draft, playlistUrl: e.target.value })}
                  placeholder={
                    branding.globalDnsUrl
                      ? `Herdará automaticamente ${branding.globalDnsUrl}`
                      : 'https://seu-servidor.exemplo/lista.m3u'
                  }
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
                {branding.globalDnsUrl && (
                  <p className="text-xs text-emerald-400 mt-1">
                    Se ficar em branco, este dispositivo receberá automaticamente o DNS, usuário e
                    senha da Lista Global.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="dev-status" className="block text-xs font-medium text-slate-300 mb-1">
                    Status da licença
                  </label>
                  <select
                    id="dev-status"
                    value={draft.status}
                    onChange={(e) =>
                      setDraft({ ...draft, status: e.target.value as 'active' | 'suspended' })
                    }
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                  >
                    <option value="active">Ativo</option>
                    <option value="suspended">Suspenso</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="dev-branch" className="block text-xs font-medium text-slate-300 mb-1">
                    Filial (opcional)
                  </label>
                  <select
                    id="dev-branch"
                    value={draft.branchId ?? ''}
                    onChange={(e) => setDraft({ ...draft, branchId: e.target.value })}
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                  >
                    <option value="">Sem filial vinculada</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                        {branch.city ? ` (${branch.city})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="dev-notes" className="block text-xs font-medium text-slate-300 mb-1">
                  Observações
                </label>
                <input
                  id="dev-notes"
                  type="text"
                  maxLength={240}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  placeholder="Smart TV, Android TV, etc."
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
              </div>

              {formError && (
                <p className="text-xs text-rose-400" role="alert">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[#232A3B]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                  style={{ backgroundColor: accent.primary }}
                >
                  {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Cadastrar dispositivo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <h2 className="font-display text-base font-semibold text-white">Remover dispositivo?</h2>
            <p className="text-sm text-slate-400">
              O cadastro de <span className="text-white font-medium">{pendingDelete.clientName}</span>{' '}
              (<span className="font-mono">{pendingDelete.macAddress}</span>) será removido e o
              vínculo com o APK será desfeito.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg cursor-pointer"
              >
                Remover
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
