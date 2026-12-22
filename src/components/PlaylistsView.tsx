import { useState } from 'react';
import { Check, Copy, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { ACCENT_PRESETS, type SavedPlaylist, type WorkspaceBranding } from '../types';
import { sanitizeQuotaMessage } from '../lib/validators';
import type { PlaylistDraft } from '../hooks/useWorkspace';

interface PlaylistsViewProps {
  branding: WorkspaceBranding;
  playlists: SavedPlaylist[];
  onCreate: (draft: PlaylistDraft) => Promise<void>;
  onUpdate: (playlistId: string, draft: PlaylistDraft) => Promise<void>;
  onDelete: (playlistId: string) => Promise<void>;
  onOpenInPlayer: (url: string) => void;
}

const EMPTY_DRAFT: PlaylistDraft = { name: '', url: '', description: '' };

export function PlaylistsView({
  branding,
  playlists,
  onCreate,
  onUpdate,
  onDelete,
  onOpenInPlayer,
}: PlaylistsViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SavedPlaylist | null>(null);
  const [draft, setDraft] = useState<PlaylistDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SavedPlaylist | null>(null);

  const openCreate = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (playlist: SavedPlaylist) => {
    setEditing(playlist);
    setDraft({ name: playlist.name, url: playlist.url, description: playlist.description });
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editing) {
        await onUpdate(editing.id, draft);
        setFeedback('Playlist atualizada.');
      } else {
        await onCreate(draft);
        setFeedback('Playlist salva.');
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

  const handleCopy = async (playlist: SavedPlaylist) => {
    try {
      await navigator.clipboard.writeText(playlist.url);
      setCopiedId(playlist.id);
      setTimeout(() => setCopiedId((prev) => (prev === playlist.id ? null : prev)), 2000);
    } catch {
      setFeedback('Não foi possível copiar automaticamente.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await onDelete(pendingDelete.id);
      setFeedback('Playlist removida.');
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
            Playlists M3U
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Salve referências para suas listas próprias ou autorizadas e abra na prévia do player.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          style={{ backgroundColor: accent.primary }}
        >
          <Plus className="w-4 h-4" />
          Nova playlist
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

      <div className="bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
        {playlists.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-400">
              Nenhuma playlist salva. Cadastre apenas links próprios ou com permissão de uso.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Plus className="w-3.5 h-3.5" />
              Cadastrar playlist
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#232A3B]">
            {playlists.map((playlist) => (
              <div
                key={playlist.id}
                className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-white/[0.02]"
              >
                <div className="min-w-0 space-y-1">
                  <h2 className="font-display text-base font-semibold text-white">
                    {playlist.name}
                  </h2>
                  <p className="font-mono text-xs text-slate-300 break-all">{playlist.url}</p>
                  {playlist.description && (
                    <p className="text-xs text-slate-500">{playlist.description}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenInPlayer(playlist.url)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    style={{ backgroundColor: accent.primary }}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Abrir no player
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy(playlist)}
                    aria-label="Copiar URL"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
                  >
                    {copiedId === playlist.id ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(playlist)}
                    aria-label="Editar playlist"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(playlist)}
                    aria-label="Excluir playlist"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-rose-400 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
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
                {editing ? 'Editar playlist' : 'Nova playlist'}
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
                <label htmlFor="pls-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome da lista
                </label>
                <input
                  id="pls-name"
                  type="text"
                  required
                  maxLength={80}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Ex.: Lista Interna de Testes"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="pls-url" className="block text-xs font-medium text-slate-300 mb-1">
                  URL direta (.m3u ou .m3u8)
                </label>
                <input
                  id="pls-url"
                  type="url"
                  required
                  maxLength={500}
                  value={draft.url}
                  onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                  placeholder="https://seu-servidor.exemplo/lista.m3u"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="pls-desc" className="block text-xs font-medium text-slate-300 mb-1">
                  Descrição
                </label>
                <input
                  id="pls-desc"
                  type="text"
                  maxLength={240}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="Opcional"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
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
                  {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Salvar playlist'}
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
            <h2 className="font-display text-base font-semibold text-white">Remover playlist?</h2>
            <p className="text-sm text-slate-400">
              A referência <span className="text-white font-medium">{pendingDelete.name}</span> será
              removida do seu painel.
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
