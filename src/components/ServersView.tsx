import { useEffect, useState } from 'react';
import { Eye, EyeOff, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  ACCENT_PRESETS,
  type ClientDevice,
  type PlaylistOutput,
  type ServerProfile,
  type ServerStatus,
  type WorkspaceBranding,
} from '../types';
import { sanitizeQuotaMessage } from '../lib/validators';
import type { GlobalPlaylistDraft, ServerDraft } from '../hooks/useWorkspace';

interface ServersViewProps {
  branding: WorkspaceBranding;
  servers: ServerProfile[];
  devices: ClientDevice[];
  onSaveGlobalPlaylist: (
    draft: GlobalPlaylistDraft,
    applyToAllDevices: boolean,
  ) => Promise<number | undefined>;
  onCreate: (draft: ServerDraft) => Promise<void>;
  onUpdate: (
    serverId: string,
    draft: ServerDraft,
    syncLinkedDevices: boolean,
  ) => Promise<number | undefined>;
  onDelete: (serverId: string) => Promise<void>;
}

const EMPTY_DRAFT: ServerDraft = { name: '', dnsUrl: '', notes: '', status: 'active' };

export function ServersView({
  branding,
  servers,
  devices,
  onSaveGlobalPlaylist,
  onCreate,
  onUpdate,
  onDelete,
}: ServersViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ServerProfile | null>(null);
  const [draft, setDraft] = useState<ServerDraft>(EMPTY_DRAFT);
  const [syncDevices, setSyncDevices] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [pendingDelete, setPendingDelete] = useState<ServerProfile | null>(null);

  const [globalDnsUrl, setGlobalDnsUrl] = useState(branding.globalDnsUrl ?? '');
  const [globalListUser, setGlobalListUser] = useState(branding.globalListUser ?? '');
  const [globalListPass, setGlobalListPass] = useState(branding.globalListPass ?? '');
  const [globalOutput, setGlobalOutput] = useState<PlaylistOutput>(branding.globalOutput ?? 'm3u8');
  const [epgUrl, setEpgUrl] = useState(branding.epgUrl ?? '');
  const [showGlobalPass, setShowGlobalPass] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [globalError, setGlobalError] = useState('');

  useEffect(() => {
    setGlobalDnsUrl(branding.globalDnsUrl ?? '');
    setGlobalListUser(branding.globalListUser ?? '');
    setGlobalListPass(branding.globalListPass ?? '');
    setGlobalOutput(branding.globalOutput ?? 'm3u8');
    setEpgUrl(branding.epgUrl ?? '');
  }, [
    branding.globalDnsUrl,
    branding.globalListUser,
    branding.globalListPass,
    branding.globalOutput,
    branding.epgUrl,
  ]);

  const handleSaveGlobal = async (e: React.FormEvent) => {
    e.preventDefault();
    setGlobalError('');
    setSavingGlobal(true);
    try {
      const activeSynced = await onSaveGlobalPlaylist(
        {
          globalDnsUrl,
          globalListUser,
          globalListPass,
          globalOutput,
          epgUrl,
        },
        true,
      );
      setFeedback(
        globalDnsUrl.trim()
          ? `Lista global salva e aplicada em ${activeSynced ?? 0} dispositivo(s) ativo(s). Dispositivos suspensos ou vencidos ficam bloqueados.`
          : 'Lista global removida.',
      );
    } catch (err) {
      setGlobalError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSavingGlobal(false);
    }
  };

  const countLinked = (serverId: string) =>
    devices.filter((device) => device.serverId === serverId).length;

  const openCreate = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setSyncDevices(true);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (server: ServerProfile) => {
    setEditing(server);
    setDraft({
      name: server.name,
      dnsUrl: server.dnsUrl,
      notes: server.notes,
      status: server.status,
    });
    setSyncDevices(true);
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editing) {
        const synced = await onUpdate(editing.id, draft, syncDevices);
        setFeedback(
          synced && synced > 0
            ? `Servidor atualizado e DNS sincronizado em ${synced} dispositivo(s) e seus APKs.`
            : 'Servidor atualizado.',
        );
      } else {
        await onCreate(draft);
        setFeedback('Servidor cadastrado.');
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

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await onDelete(pendingDelete.id);
      setFeedback('Servidor removido e dispositivos vinculados foram desvinculados.');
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
            Servidores / DNS
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Gerencie seus endpoints autorizados e atualize a URL em massa para dispositivos e APKs
            vinculados.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          style={{ backgroundColor: accent.primary }}
        >
          <Plus className="w-4 h-4" />
          Novo servidor
        </button>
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

      <form
        onSubmit={handleSaveGlobal}
        className="bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 space-y-4"
      >
        <div>
          <h2 className="font-display text-base font-semibold text-white">
            Lista global (DNS único para todos os clientes liberados)
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Configure um único DNS, usuário e senha. Todo dispositivo liberado em{' '}
            <strong className="text-slate-200">Dispositivos</strong> recebe automaticamente esta
            lista no APK; aparelhos suspensos ou expirados não recebem o endereço.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label htmlFor="global-dns" className="block text-xs font-medium text-slate-300 mb-1">
              DNS único do servidor (http:// ou https://)
            </label>
            <input
              id="global-dns"
              type="url"
              maxLength={300}
              value={globalDnsUrl}
              onChange={(e) => setGlobalDnsUrl(e.target.value)}
              placeholder="http://seu-servidor.exemplo:8080"
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="global-user" className="block text-xs font-medium text-slate-300 mb-1">
              Usuário da lista
            </label>
            <input
              id="global-user"
              type="text"
              maxLength={120}
              autoComplete="off"
              value={globalListUser}
              onChange={(e) => setGlobalListUser(e.target.value)}
              placeholder="Seu usuário autorizado"
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="global-pass" className="block text-xs font-medium text-slate-300 mb-1">
              Senha da lista
            </label>
            <div className="relative">
              <input
                id="global-pass"
                type={showGlobalPass ? 'text' : 'password'}
                maxLength={120}
                autoComplete="new-password"
                value={globalListPass}
                onChange={(e) => setGlobalListPass(e.target.value)}
                placeholder="Sua senha autorizada"
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg pl-3 pr-10 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowGlobalPass((v) => !v)}
                aria-label={showGlobalPass ? 'Ocultar senha' : 'Mostrar senha'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                {showGlobalPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="global-epg" className="block text-xs font-medium text-slate-300 mb-1">
              URL do Guia EPG (XMLTV) — opcional
            </label>
            <input
              id="global-epg"
              type="url"
              maxLength={500}
              value={epgUrl}
              onChange={(e) => setEpgUrl(e.target.value)}
              placeholder="Automático pela lista M3U ou http://seu-servidor.exemplo:8080/xmltv.php"
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Se ficar em branco, o player detecta automaticamente o cabeçalho <code className="text-slate-400">url-tvg</code> da lista M3U ou <code className="text-slate-400">xmltv.php</code> do servidor.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <label htmlFor="global-output" className="text-slate-400">
              Formato:
            </label>
            <select
              id="global-output"
              value={globalOutput}
              onChange={(e) => setGlobalOutput(e.target.value as PlaylistOutput)}
              className="bg-[#0B0E14] border border-[#232A3B] rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none"
            >
              <option value="m3u8">HLS (.m3u8)</option>
              <option value="ts">MPEG-TS (.ts)</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={savingGlobal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            {savingGlobal ? 'Aplicando...' : 'Salvar e liberar para todos os ativos'}
          </button>
        </div>

        {globalError && (
          <p className="text-xs text-rose-400" role="alert">
            {globalError}
          </p>
        )}
      </form>

      <div className="bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
        {servers.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-400">Nenhum servidor cadastrado ainda.</p>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar primeiro servidor
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#232A3B]">
            {servers.map((server) => {
              const linkedCount = countLinked(server.id);
              return (
                <div
                  key={server.id}
                  className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-white/[0.02]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-base font-semibold text-white">
                        {server.name}
                      </h2>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span
                        className={`text-xs font-medium ${
                          server.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {server.status === 'active' ? 'Ativo' : 'Manutenção'}
                      </span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="text-xs text-slate-400 tabular-nums">
                        {linkedCount} {linkedCount === 1 ? 'dispositivo' : 'dispositivos'}
                      </span>
                    </div>
                    <p className="font-mono text-xs text-slate-300 break-all">{server.dnsUrl}</p>
                    {server.notes && <p className="text-xs text-slate-500">{server.notes}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(server)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 border border-[#232A3B] hover:border-slate-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Editar / Trocar DNS
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(server)}
                      aria-label="Excluir servidor"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-rose-400 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#232A3B] shrink-0">
              <h2 className="font-display text-base font-semibold text-white">
                {editing ? 'Editar servidor / Troca de DNS' : 'Novo servidor'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="srv-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome do servidor
                </label>
                <input
                  id="srv-name"
                  type="text"
                  required
                  maxLength={80}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Ex.: Servidor Principal BR"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="srv-dns" className="block text-xs font-medium text-slate-300 mb-1">
                  URL base / DNS (http ou https)
                </label>
                <input
                  id="srv-dns"
                  type="url"
                  required
                  maxLength={300}
                  value={draft.dnsUrl}
                  onChange={(e) => setDraft({ ...draft, dnsUrl: e.target.value })}
                  placeholder="https://dns.seu-servidor.exemplo"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="srv-status" className="block text-xs font-medium text-slate-300 mb-1">
                    Status
                  </label>
                  <select
                    id="srv-status"
                    value={draft.status}
                    onChange={(e) => setDraft({ ...draft, status: e.target.value as ServerStatus })}
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                  >
                    <option value="active">Ativo</option>
                    <option value="maintenance">Manutenção</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="srv-notes" className="block text-xs font-medium text-slate-300 mb-1">
                    Observações
                  </label>
                  <input
                    id="srv-notes"
                    type="text"
                    maxLength={240}
                    value={draft.notes}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                    placeholder="Opcional"
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                  />
                </div>
              </div>

              {editing && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0E14] border border-[#232A3B] text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncDevices}
                    onChange={(e) => setSyncDevices(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Aplicar nova URL de DNS em massa para todos os{' '}
                    <strong className="text-white tabular-nums">{countLinked(editing.id)}</strong>{' '}
                    dispositivos vinculados (e seus APKs).
                  </span>
                </label>
              )}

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
                  {saving ? 'Salvando...' : editing ? 'Salvar e sincronizar' : 'Cadastrar servidor'}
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
            <h2 className="font-display text-base font-semibold text-white">Remover servidor?</h2>
            <p className="text-sm text-slate-400">
              O servidor <span className="text-white font-medium">{pendingDelete.name}</span> será
              excluído. Os{' '}
              <span className="text-white tabular-nums">{countLinked(pendingDelete.id)}</span>{' '}
              dispositivos vinculados serão desvinculados automaticamente.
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
