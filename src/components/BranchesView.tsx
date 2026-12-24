import { useMemo, useState } from 'react';
import {
  Building2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  SCHEMA_LIMITS,
  type BranchRecord,
  type BranchStatus,
  type ClientDevice,
  type WorkspaceBranding,
} from '../types';
import type { BranchDraft } from '../hooks/useWorkspace';
import { sanitizeQuotaMessage } from '../lib/validators';

interface BranchesViewProps {
  branding: WorkspaceBranding;
  branches: BranchRecord[];
  devices: ClientDevice[];
  onCreate: (draft: BranchDraft) => Promise<void>;
  onUpdate: (branchId: string, draft: BranchDraft) => Promise<void>;
  onDelete: (branchId: string) => Promise<void>;
}

const EMPTY_DRAFT: BranchDraft = {
  name: '',
  code: '',
  managerName: '',
  city: '',
  state: '',
  status: 'active',
  maxDevices: 100,
  notes: '',
};

type StatusFilter = 'all' | BranchStatus;

export function BranchesView({
  branding,
  branches,
  devices,
  onCreate,
  onUpdate,
  onDelete,
}: BranchesViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BranchRecord | null>(null);
  const [draft, setDraft] = useState<BranchDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [pendingDelete, setPendingDelete] = useState<BranchRecord | null>(null);

  const deviceCountByBranch = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of devices) {
      if (!d.branchId) continue;
      counts.set(d.branchId, (counts.get(d.branchId) ?? 0) + 1);
    }
    return counts;
  }, [devices]);

  const unassignedCount = useMemo(
    () => devices.filter((d) => !d.branchId).length,
    [devices],
  );
  const activeCount = useMemo(
    () => branches.filter((b) => b.status === 'active').length,
    [branches],
  );
  const assignedCount = devices.length - unassignedCount;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branches.filter((b) => {
      if (filter !== 'all' && b.status !== filter) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        b.managerName.toLowerCase().includes(q) ||
        b.city.toLowerCase().includes(q) ||
        b.state.toLowerCase().includes(q)
      );
    });
  }, [branches, search, filter]);

  const openCreate = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (branch: BranchRecord) => {
    setEditing(branch);
    setDraft({
      name: branch.name,
      code: branch.code,
      managerName: branch.managerName,
      city: branch.city,
      state: branch.state,
      status: branch.status,
      maxDevices: branch.maxDevices,
      notes: branch.notes,
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFeedback('');
    setSaving(true);
    try {
      if (editing) {
        await onUpdate(editing.id, draft);
        setFeedback('Filial atualizada com sucesso.');
      } else {
        await onCreate(draft);
        setFeedback('Filial cadastrada com sucesso.');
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

  const handleDelete = async (branch: BranchRecord) => {
    setFeedback('');
    try {
      await onDelete(branch.id);
      setPendingDelete(null);
      setFeedback('Filial removida e dispositivos desvinculados.');
    } catch (err) {
      setFeedback(sanitizeQuotaMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Filiais
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Organize revendedores, cidades e pontos de atendimento em unidades independentes.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          style={{ backgroundColor: accent.primary }}
        >
          <Plus className="w-4 h-4 shrink-0" />
          Nova filial
        </button>
      </div>

      {/* Metrics row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Total de filiais', value: branches.length },
          { label: 'Filiais ativas', value: activeCount },
          { label: 'Dispositivos em filiais', value: assignedCount },
          { label: 'Sem filial vinculada', value: unassignedCount },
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

      {feedback && (
        <p className="text-xs text-emerald-400" role="status">
          {feedback}
        </p>
      )}

      {/* Search and filter bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar filial por nome, código, responsável ou cidade..."
            className="w-full min-h-[40px] bg-[#121620] border border-[#232A3B] focus:border-slate-500 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#121620] border border-[#232A3B] rounded-lg self-start">
          {(
            [
              { key: 'all', label: 'Todas' },
              { key: 'active', label: 'Ativas' },
              { key: 'paused', label: 'Pausadas' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setFilter(opt.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === opt.key
                  ? 'bg-[#1F2738] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Building2 className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-200">
              {branches.length === 0
                ? 'Nenhuma filial cadastrada ainda'
                : 'Nenhuma filial corresponde à busca'}
            </p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Cadastre filiais regionais para agrupar aparelhos, acompanhar cotas e organizar sua
              operação.
            </p>
            {branches.length === 0 && (
              <button
                type="button"
                onClick={openCreate}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                <Plus className="w-4 h-4" />
                Cadastrar primeira filial
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#232A3B] text-xs font-medium text-slate-400">
                  <th className="px-4 py-3">Filial</th>
                  <th className="px-4 py-3">Responsável</th>
                  <th className="px-4 py-3">Localidade</th>
                  <th className="px-4 py-3 text-right">Dispositivos</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232A3B]/70 text-sm">
                {filtered.map((branch) => {
                  const used = deviceCountByBranch.get(branch.id) ?? 0;
                  const loc = [branch.city, branch.state].filter(Boolean).join(' / ') || '—';
                  return (
                    <tr key={branch.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{branch.name}</div>
                        <div className="font-mono text-xs text-slate-400 mt-0.5 tabular-nums">
                          {branch.code}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-300">
                        {branch.managerName || '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-300">{loc}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-200">
                        {used}
                        {branch.maxDevices > 0 ? ` / ${branch.maxDevices}` : ''}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs font-medium ${
                            branch.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {branch.status === 'active' ? 'Ativa' : 'Pausada'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(branch)}
                            aria-label={`Editar ${branch.name}`}
                            className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(branch)}
                            aria-label={`Excluir ${branch.name}`}
                            className="p-2 text-slate-400 hover:text-rose-400 rounded-lg cursor-pointer"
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
        )}
      </div>

      {/* Create / Edit modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="branch-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-lg bg-[#121620] border border-[#232A3B] rounded-xl p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="branch-modal-title" className="font-display text-lg font-semibold text-white">
                {editing ? 'Editar filial' : 'Nova filial'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar"
                className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="br-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome da filial
                </label>
                <input
                  id="br-name"
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.BRANCH_NAME_MAX}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Ex.: Filial Centro"
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="br-code" className="block text-xs font-medium text-slate-300 mb-1">
                  Código
                </label>
                <input
                  id="br-code"
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.BRANCH_CODE_MAX}
                  value={draft.code}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                    })
                  }
                  placeholder="SP-01"
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="br-manager" className="block text-xs font-medium text-slate-300 mb-1">
                  Responsável
                </label>
                <input
                  id="br-manager"
                  type="text"
                  maxLength={SCHEMA_LIMITS.MANAGER_NAME_MAX}
                  value={draft.managerName}
                  onChange={(e) => setDraft({ ...draft, managerName: e.target.value })}
                  placeholder="Nome do gerente"
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="br-max" className="block text-xs font-medium text-slate-300 mb-1">
                  Limite de dispositivos (0 = ilimitado)
                </label>
                <input
                  id="br-max"
                  type="number"
                  min={0}
                  max={100000}
                  value={draft.maxDevices}
                  onChange={(e) =>
                    setDraft({ ...draft, maxDevices: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-white tabular-nums focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="br-city" className="block text-xs font-medium text-slate-300 mb-1">
                  Cidade
                </label>
                <input
                  id="br-city"
                  type="text"
                  maxLength={SCHEMA_LIMITS.CITY_MAX}
                  value={draft.city}
                  onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                  placeholder="São Paulo"
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="br-state" className="block text-xs font-medium text-slate-300 mb-1">
                  Estado / UF
                </label>
                <input
                  id="br-state"
                  type="text"
                  maxLength={SCHEMA_LIMITS.STATE_MAX}
                  value={draft.state}
                  onChange={(e) => setDraft({ ...draft, state: e.target.value })}
                  placeholder="SP"
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="br-status" className="block text-xs font-medium text-slate-300 mb-1">
                  Status
                </label>
                <select
                  id="br-status"
                  value={draft.status}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      status: e.target.value === 'paused' ? 'paused' : 'active',
                    })
                  }
                  className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                >
                  <option value="active">Ativa</option>
                  <option value="paused">Pausada</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="br-notes" className="block text-xs font-medium text-slate-300 mb-1">
                Observações
              </label>
              <textarea
                id="br-notes"
                rows={2}
                maxLength={SCHEMA_LIMITS.NOTES_MAX}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none resize-none"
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
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-300 border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Cadastrar filial'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm delete modal */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-[#121620] border border-[#232A3B] rounded-xl p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-white">
              Excluir filial {pendingDelete.name}?
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Os dispositivos vinculados continuarão ativos, mas ficarão sem filial associada.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-300 border border-[#232A3B] rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(pendingDelete)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg cursor-pointer"
              >
                Confirmar exclusão
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
