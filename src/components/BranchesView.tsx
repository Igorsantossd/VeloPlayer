import { useMemo, useState } from 'react';
import {
  Building2,
  KeyRound,
  Mail,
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
  onResetBranchPassword?: (email: string) => Promise<void>;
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
  accessEmail: '',
  accessPassword: '',
  accessEnabled: true,
  canAddDevices: true,
  canToggleDevices: true,
};

type StatusFilter = 'all' | BranchStatus;

export function BranchesView({
  branding,
  branches,
  devices,
  onCreate,
  onUpdate,
  onDelete,
  onResetBranchPassword,
}: BranchesViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.sky;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BranchRecord | null>(null);
  const [draft, setDraft] = useState<BranchDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState('');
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
  const loginEnabledCount = useMemo(
    () => branches.filter((b) => Boolean(b.accessUid) && b.accessEnabled !== false && b.status === 'active').length,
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
        b.state.toLowerCase().includes(q) ||
        (b.accessEmail ?? '').toLowerCase().includes(q)
      );
    });
  }, [branches, search, filter]);

  const openCreate = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setFormError('');
    setResetNotice('');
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
      accessEmail: branch.accessEmail ?? '',
      accessPassword: '',
      accessEnabled: branch.accessEnabled !== false,
      canAddDevices: branch.canAddDevices !== false,
      canToggleDevices: branch.canToggleDevices !== false,
    });
    setFormError('');
    setResetNotice('');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFeedback('');
    setResetNotice('');
    setSaving(true);
    try {
      if (editing) {
        await onUpdate(editing.id, draft);
        setFeedback('Filial e permissões de acesso atualizadas.');
      } else {
        await onCreate(draft);
        setFeedback(
          draft.accessEmail?.trim()
            ? 'Filial criada com login exclusivo ativo.'
            : 'Filial cadastrada com sucesso.',
        );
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

  const handleSendPasswordReset = async () => {
    const email = (editing?.accessEmail ?? draft.accessEmail ?? '').trim();
    if (!email || !onResetBranchPassword) return;
    setResetBusy(true);
    setFormError('');
    setResetNotice('');
    try {
      await onResetBranchPassword(email);
      setResetNotice(`Link de nova senha enviado para ${email}.`);
    } catch (err) {
      setFormError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Não foi possível enviar o link de recuperação agora.',
      );
    } finally {
      setResetBusy(false);
    }
  };

  const handleDelete = async (branch: BranchRecord) => {
    setFeedback('');
    try {
      await onDelete(branch.id);
      setPendingDelete(null);
      setFeedback('Filial removida, acesso revogado e dispositivos desvinculados.');
    } catch (err) {
      setFeedback(sanitizeQuotaMessage(err));
    }
  };

  const hasExistingLogin = Boolean(editing?.accessUid);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Filiais
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Crie unidades com login próprio, cotas e permissões isoladas para cada revendedor.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white rounded-xl vp-smooth cursor-pointer whitespace-nowrap shrink-0"
          style={{ backgroundColor: accent.primary }}
        >
          <Plus className="w-4 h-4 shrink-0" />
          Nova filial
        </button>
      </div>

      {/* Metrics row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Total de filiais', value: branches.length, tone: 'text-white' },
          { label: 'Filiais ativas', value: activeCount, tone: 'text-emerald-400' },
          { label: 'Logins ativos', value: loginEnabledCount, tone: 'text-sky-300' },
          { label: 'Dispositivos em filiais', value: assignedCount, tone: 'text-white' },
        ].map((item) => (
          <div key={item.label} className="vp-glass-panel rounded-2xl px-4 py-4">
            <p className="text-xs text-slate-400">{item.label}</p>
            <p className={`font-display text-2xl font-bold tabular-nums mt-1 ${item.tone}`}>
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
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, código, responsável, cidade ou e-mail..."
            className="w-full min-h-[42px] bg-[#060C18]/90 border border-sky-400/20 focus:border-sky-400/55 rounded-xl pl-10 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none vp-smooth"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#060C18]/90 border border-sky-400/15 rounded-xl self-start">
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
              className={`px-3 py-1.5 text-xs font-medium rounded-lg vp-smooth whitespace-nowrap shrink-0 cursor-pointer ${
                filter === opt.key
                  ? 'bg-sky-500/20 text-white border border-sky-400/35'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="vp-glass-panel rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Building2 className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-200">
              {branches.length === 0
                ? 'Nenhuma filial cadastrada ainda'
                : 'Nenhuma filial corresponde à busca'}
            </p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Cadastre unidades com acesso exclusivo para cada parceiro gerenciar somente seus
              próprios dispositivos.
            </p>
            {branches.length === 0 && (
              <button
                type="button"
                onClick={openCreate}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl cursor-pointer"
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
                <tr className="border-b border-sky-400/15 text-xs font-medium text-slate-400">
                  <th className="px-4 py-3.5">Filial</th>
                  <th className="px-4 py-3.5">Acesso do portal</th>
                  <th className="px-4 py-3.5">Localidade</th>
                  <th className="px-4 py-3.5 text-right">Dispositivos</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sky-400/10 text-sm">
                {filtered.map((branch) => {
                  const used = deviceCountByBranch.get(branch.id) ?? 0;
                  const loc = [branch.city, branch.state].filter(Boolean).join(' / ') || '—';
                  const hasLogin = Boolean(branch.accessUid && branch.accessEmail);
                  const loginActive = hasLogin && branch.accessEnabled !== false && branch.status === 'active';
                  return (
                    <tr key={branch.id} className="hover:bg-sky-400/[0.03] vp-smooth">
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-white">{branch.name}</div>
                        <div className="font-mono text-xs text-slate-400 mt-0.5 tabular-nums">
                          {branch.code}
                          {branch.managerName ? ` · ${branch.managerName}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {hasLogin ? (
                          <div>
                            <div className="text-xs text-slate-200 truncate max-w-[210px]">
                              {branch.accessEmail}
                            </div>
                            <div
                              className={`text-[11px] font-medium mt-0.5 ${
                                loginActive ? 'text-sky-300' : 'text-amber-400'
                              }`}
                            >
                              {loginActive ? 'Login ativo' : 'Login bloqueado'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">Sem login</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-slate-300">{loc}</td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-200">
                        {used}
                        {branch.maxDevices > 0 ? ` / ${branch.maxDevices}` : ''}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`text-xs font-medium ${
                            branch.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {branch.status === 'active' ? 'Ativa' : 'Pausada'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(branch)}
                            aria-label={`Editar ${branch.name}`}
                            className="p-2 text-slate-400 hover:text-white rounded-lg vp-smooth cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(branch)}
                            aria-label={`Excluir ${branch.name}`}
                            className="p-2 text-slate-400 hover:text-rose-400 rounded-lg vp-smooth cursor-pointer"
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
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="branch-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-xl vp-glass-elevated vp-corner-frame rounded-2xl p-6 space-y-5 max-h-[90dvh] overflow-y-auto"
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
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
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
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm font-mono text-white focus:outline-none"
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
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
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
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm font-mono text-white tabular-nums focus:outline-none"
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
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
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
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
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
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
                >
                  <option value="active">Ativa</option>
                  <option value="paused">Pausada</option>
                </select>
              </div>
            </div>

            {/* Dedicated per-branch access credentials */}
            <div className="border-t border-sky-400/15 pt-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-sky-400 shrink-0" />
                  <h3 className="text-sm font-semibold text-white">Acesso exclusivo da filial</h3>
                </div>
                {hasExistingLogin && editing?.accessEmail && onResetBranchPassword && (
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={() => void handleSendPasswordReset()}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    {resetBusy ? 'Enviando...' : 'Enviar nova senha'}
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">
                Cada filial acessa somente os próprios dispositivos, sem ver senhas da lista global,
                PIX ou outras unidades. Pausar a filial revoga o acesso na hora.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="br-email" className="block text-xs font-medium text-slate-300 mb-1">
                    E-mail de login (opcional)
                  </label>
                  <input
                    id="br-email"
                    type="email"
                    maxLength={SCHEMA_LIMITS.ACCESS_EMAIL_MAX}
                    value={draft.accessEmail ?? ''}
                    onChange={(e) => setDraft({ ...draft, accessEmail: e.target.value })}
                    placeholder="filial@seudominio.com"
                    className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="br-pass" className="block text-xs font-medium text-slate-300 mb-1">
                    {hasExistingLogin ? 'Nova senha (se trocar e-mail)' : 'Senha inicial (mín. 6)'}
                  </label>
                  <input
                    id="br-pass"
                    type="password"
                    minLength={6}
                    value={draft.accessPassword ?? ''}
                    onChange={(e) => setDraft({ ...draft, accessPassword: e.target.value })}
                    placeholder={hasExistingLogin ? 'Já criada' : 'Defina uma senha forte'}
                    className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={draft.accessEnabled !== false}
                    onChange={(e) => setDraft({ ...draft, accessEnabled: e.target.checked })}
                    className="accent-sky-500 w-4 h-4 rounded"
                  />
                  Acesso ativo
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={draft.canAddDevices !== false}
                    onChange={(e) => setDraft({ ...draft, canAddDevices: e.target.checked })}
                    className="accent-sky-500 w-4 h-4 rounded"
                  />
                  Cadastrar aparelhos
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={draft.canToggleDevices !== false}
                    onChange={(e) => setDraft({ ...draft, canToggleDevices: e.target.checked })}
                    className="accent-sky-500 w-4 h-4 rounded"
                  />
                  Editar e renovar
                </label>
              </div>

              {resetNotice && (
                <p className="text-xs text-emerald-400" role="status">
                  {resetNotice}
                </p>
              )}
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
                className="w-full bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none resize-none"
              />
            </div>

            {formError && (
              <p className="text-xs text-rose-400" role="alert">
                {formError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-sky-400/15">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-300 border border-sky-400/20 hover:border-sky-400/45 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 py-2 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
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
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md vp-glass-elevated rounded-2xl p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-white">
              Excluir filial {pendingDelete.name}?
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              O login exclusivo desta filial será revogado imediatamente. Os dispositivos vinculados
              continuarão ativos, mas ficarão sem filial associada.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-300 border border-sky-400/20 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(pendingDelete)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl cursor-pointer"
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
