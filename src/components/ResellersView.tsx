import { useMemo, useState } from 'react';
import {
  Briefcase,
  KeyRound,
  Minus,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  SCHEMA_LIMITS,
  type ResellerPlanRecord,
  type ResellerRecord,
  type ResellerStatus,
  type WorkspaceBranding,
} from '../types';
import type { ResellerDraft, ResellerPlanDraft } from '../hooks/useWorkspace';
import { formatCurrencyBrl, parseBrlToCents } from '../lib/mercadoPago';
import { addDaysToIso, formatIsoPtBr, getTodayIso, sanitizeQuotaMessage } from '../lib/validators';

interface ResellersViewProps {
  branding: WorkspaceBranding;
  resellers: ResellerRecord[];
  plans: ResellerPlanRecord[];
  onCreatePlan: (draft: ResellerPlanDraft) => Promise<void>;
  onUpdatePlan: (planId: string, draft: ResellerPlanDraft) => Promise<void>;
  onDeletePlan: (planId: string) => Promise<void>;
  onCreateReseller: (draft: ResellerDraft) => Promise<void>;
  onUpdateReseller: (resellerId: string, draft: ResellerDraft) => Promise<void>;
  onAdjustCredits: (reseller: ResellerRecord, delta: number) => Promise<void>;
  onDeleteReseller: (resellerId: string) => Promise<void>;
}

const EMPTY_PLAN_DRAFT: ResellerPlanDraft = {
  name: '',
  credits: 10,
  priceCents: 15000,
  durationDays: 30,
  maxDevices: 10,
  status: 'active',
  notes: '',
};

const EMPTY_RESELLER_DRAFT: ResellerDraft = {
  name: '',
  contact: '',
  email: '',
  planId: '',
  creditsBalance: 10,
  status: 'active',
  expiresAt: addDaysToIso(getTodayIso(), 30),
  notes: '',
  accessUsername: '',
  accessPassword: '',
  accessEnabled: true,
};

function centsToInput(cents: number): string {
  return (Math.max(0, cents) / 100).toFixed(2).replace('.', ',');
}

export function ResellersView({
  branding,
  resellers,
  plans,
  onCreatePlan,
  onUpdatePlan,
  onDeletePlan,
  onCreateReseller,
  onUpdateReseller,
  onAdjustCredits,
  onDeleteReseller,
}: ResellersViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.sky;
  const [subTab, setSubTab] = useState<'resellers' | 'plans'>('resellers');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ResellerStatus>('all');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Reseller modal
  const [resellerModalOpen, setResellerModalOpen] = useState(false);
  const [editingResellerId, setEditingResellerId] = useState<string | null>(null);
  const [resellerDraft, setResellerDraft] = useState<ResellerDraft>(EMPTY_RESELLER_DRAFT);
  const [savingReseller, setSavingReseller] = useState(false);

  // Plan modal
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planDraft, setPlanDraft] = useState<ResellerPlanDraft>(EMPTY_PLAN_DRAFT);
  const [planPriceInput, setPlanPriceInput] = useState(centsToInput(EMPTY_PLAN_DRAFT.priceCents));
  const [savingPlan, setSavingPlan] = useState(false);

  // Quick credit adjustment busy id
  const [creditBusyId, setCreditBusyId] = useState<string | null>(null);

  const activeResellersCount = useMemo(
    () => resellers.filter((r) => r.status === 'active').length,
    [resellers],
  );
  const totalCreditsInCirculation = useMemo(
    () => resellers.reduce((acc, r) => acc + (r.creditsBalance || 0), 0),
    [resellers],
  );
  const activePlansCount = useMemo(
    () => plans.filter((p) => p.status === 'active').length,
    [plans],
  );

  const filteredResellers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return resellers.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.contact.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (r.accessUsername ?? '').toLowerCase().includes(q) ||
        r.planNameSnapshot.toLowerCase().includes(q)
      );
    });
  }, [resellers, search, statusFilter]);

  const showNotice = (msg: string) => {
    setFeedback(msg);
    setErrorMsg('');
    window.setTimeout(() => setFeedback((prev) => (prev === msg ? '' : prev)), 3200);
  };

  const openNewReseller = () => {
    const defaultPlan = plans.find((p) => p.status === 'active') ?? plans[0];
    setEditingResellerId(null);
    setResellerDraft({
      ...EMPTY_RESELLER_DRAFT,
      planId: defaultPlan?.id ?? '',
      creditsBalance: defaultPlan?.credits ?? 0,
      expiresAt: addDaysToIso(getTodayIso(), defaultPlan?.durationDays ?? 30),
    });
    setErrorMsg('');
    setResellerModalOpen(true);
  };

  const openEditReseller = (item: ResellerRecord) => {
    setEditingResellerId(item.id);
    setResellerDraft({
      name: item.name,
      contact: item.contact,
      email: item.email,
      planId: item.planId,
      creditsBalance: item.creditsBalance,
      status: item.status,
      expiresAt: item.expiresAt,
      notes: item.notes,
      accessUsername: item.accessUsername ?? '',
      accessPassword: '',
      accessEnabled: item.accessEnabled !== false,
    });
    setErrorMsg('');
    setResellerModalOpen(true);
  };

  const handleSelectPlanForReseller = (nextPlanId: string) => {
    const chosen = plans.find((p) => p.id === nextPlanId);
    setResellerDraft((prev) => ({
      ...prev,
      planId: nextPlanId,
      creditsBalance: !editingResellerId && chosen ? chosen.credits : prev.creditsBalance,
      expiresAt:
        !editingResellerId && chosen
          ? addDaysToIso(getTodayIso(), chosen.durationDays)
          : prev.expiresAt,
    }));
  };

  const handleSubmitReseller = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingReseller(true);
    setErrorMsg('');
    try {
      if (editingResellerId) {
        await onUpdateReseller(editingResellerId, resellerDraft);
        showNotice('Revendedor atualizado com sucesso.');
      } else {
        await onCreateReseller(resellerDraft);
        showNotice('Revendedor cadastrado com sucesso.');
      }
      setResellerModalOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSavingReseller(false);
    }
  };

  const handleToggleResellerStatus = async (item: ResellerRecord) => {
    setErrorMsg('');
    try {
      await onUpdateReseller(item.id, {
        name: item.name,
        contact: item.contact,
        email: item.email,
        planId: item.planId,
        creditsBalance: item.creditsBalance,
        status: item.status === 'active' ? 'paused' : 'active',
        expiresAt: item.expiresAt,
        notes: item.notes,
        accessUsername: item.accessUsername ?? '',
        accessEnabled: item.accessEnabled !== false,
      });
      showNotice(item.status === 'active' ? 'Revendedor pausado.' : 'Revendedor reativado.');
    } catch (err) {
      setErrorMsg(sanitizeQuotaMessage(err));
    }
  };

  const handleQuickCredits = async (item: ResellerRecord, delta: number) => {
    setCreditBusyId(item.id);
    setErrorMsg('');
    try {
      await onAdjustCredits(item, delta);
      showNotice(
        delta > 0
          ? `+${delta} crédito(s) adicionados a ${item.name}.`
          : `${delta} crédito(s) removidos de ${item.name}.`,
      );
    } catch (err) {
      setErrorMsg(sanitizeQuotaMessage(err));
    } finally {
      setCreditBusyId(null);
    }
  };

  const openNewPlan = () => {
    setEditingPlanId(null);
    setPlanDraft(EMPTY_PLAN_DRAFT);
    setPlanPriceInput(centsToInput(EMPTY_PLAN_DRAFT.priceCents));
    setErrorMsg('');
    setPlanModalOpen(true);
  };

  const openEditPlan = (plan: ResellerPlanRecord) => {
    setEditingPlanId(plan.id);
    setPlanDraft({
      name: plan.name,
      credits: plan.credits,
      priceCents: plan.priceCents,
      durationDays: plan.durationDays,
      maxDevices: plan.maxDevices,
      status: plan.status,
      notes: plan.notes,
    });
    setPlanPriceInput(centsToInput(plan.priceCents));
    setErrorMsg('');
    setPlanModalOpen(true);
  };

  const handleSubmitPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPlan(true);
    setErrorMsg('');
    const parsedCents = parseBrlToCents(planPriceInput);
    try {
      const payload: ResellerPlanDraft = {
        ...planDraft,
        priceCents: parsedCents,
      };
      if (editingPlanId) {
        await onUpdatePlan(editingPlanId, payload);
        showNotice('Plano de revenda atualizado.');
      } else {
        await onCreatePlan(payload);
        showNotice('Plano de revenda criado.');
      }
      setPlanModalOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSavingPlan(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-sky-300/85 mb-1">Rede comercial</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Revenda e Planos
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Gerencie revendedores, saldo de créditos e crie pacotes comerciais de revenda.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openNewPlan}
            className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#050A14]/85 border border-sky-400/20 hover:border-sky-400/45 rounded-xl vp-smooth cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Novo plano
          </button>
          <button
            type="button"
            onClick={openNewReseller}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl vp-smooth cursor-pointer whitespace-nowrap"
            style={{ backgroundColor: accent.primary }}
          >
            <Plus className="w-4 h-4" />
            Novo revendedor
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Revendedores', value: resellers.length, tone: 'text-white' },
          { label: 'Ativos', value: activeResellersCount, tone: 'text-emerald-400' },
          {
            label: 'Créditos em saldo',
            value: totalCreditsInCirculation,
            tone: 'text-sky-300',
          },
          { label: 'Planos ativos', value: activePlansCount, tone: 'text-white' },
        ].map((metric) => (
          <div key={metric.label} className="vp-glass-panel rounded-2xl p-4 sm:p-5">
            <p className="text-xs text-slate-400">{metric.label}</p>
            <p className={`font-display text-2xl sm:text-3xl font-bold mt-2 tabular-nums ${metric.tone}`}>
              {metric.value}
            </p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex items-center p-1 rounded-xl bg-[#050A14]/85 border border-sky-400/15"
          role="tablist"
          aria-label="Seções de revenda"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'resellers'}
            onClick={() => setSubTab('resellers')}
            className={`min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-lg vp-smooth cursor-pointer ${
              subTab === 'resellers' ? 'bg-sky-500/20 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Revendedores ({resellers.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'plans'}
            onClick={() => setSubTab('plans')}
            className={`min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-lg vp-smooth cursor-pointer ${
              subTab === 'plans' ? 'bg-sky-500/20 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Planos de revenda ({plans.length})
          </button>
        </div>

        {subTab === 'resellers' && (
          <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
            <div className="relative min-w-[200px] flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar nome, contato, plano..."
                className="w-full min-h-[40px] bg-[#050A14]/85 border border-sky-400/15 focus:border-sky-400/45 rounded-xl pl-8 pr-3 py-1.5 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | ResellerStatus)}
              aria-label="Filtrar status"
              className="min-h-[40px] bg-[#050A14]/85 border border-sky-400/15 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="all">Todos</option>
              <option value="active">Ativos</option>
              <option value="paused">Pausados</option>
            </select>
          </div>
        )}
      </div>

      {feedback && (
        <p className="text-xs font-medium text-emerald-400" role="status">
          {feedback}
        </p>
      )}
      {errorMsg && !resellerModalOpen && !planModalOpen && (
        <p className="text-xs font-medium text-rose-400" role="alert">
          {errorMsg}
        </p>
      )}

      {subTab === 'resellers' ? (
        <section className="vp-glass-panel rounded-2xl overflow-hidden">
          {filteredResellers.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Briefcase className="w-8 h-8 text-sky-400/60 mx-auto" />
              <p className="text-sm text-slate-300 font-medium">
                {resellers.length === 0
                  ? 'Nenhum revendedor cadastrado ainda.'
                  : 'Nenhum revendedor encontrado para o filtro atual.'}
              </p>
              {resellers.length === 0 && (
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Crie um plano de revenda primeiro ou cadastre diretamente seu primeiro parceiro
                  com saldo de créditos.
                </p>
              )}
            </div>
          ) : (
            <div className="divide-y divide-sky-400/10">
              {filteredResellers.map((item) => {
                const planName =
                  plans.find((p) => p.id === item.planId)?.name || item.planNameSnapshot || 'Sem plano';
                const busy = creditBusyId === item.id;
                return (
                  <div
                    key={item.id}
                    className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-sky-400/[0.02] vp-smooth"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h3 className="font-display text-base font-semibold text-white truncate">
                          {item.name}
                        </h3>
                        <span
                          className={`text-xs font-medium ${
                            item.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {item.status === 'active' ? 'Ativo' : 'Pausado'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                        <span className="text-sky-300/90 font-medium">{planName}</span>
                        {item.accessUsername && (
                          <span className="inline-flex items-center gap-1 font-mono text-emerald-300/90">
                            <KeyRound className="w-3 h-3" />@{item.accessUsername}
                          </span>
                        )}
                        {item.contact && <span>{item.contact}</span>}
                        {item.email && <span className="font-mono">{item.email}</span>}
                        {item.expiresAt && (
                          <span className="font-mono tabular-nums">
                            Vence {formatIsoPtBr(item.expiresAt)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-500">
                        <span>Usados: {item.creditsUsed ?? 0}</span>
                        <span className={(item.creditsDeletedLost ?? 0) > 0 ? 'text-amber-400/90' : ''}>
                          Excluídos (sem estorno): {item.creditsDeletedLost ?? 0}
                        </span>
                      </div>
                      {item.notes && (
                        <p className="text-xs text-slate-500 truncate max-w-2xl">{item.notes}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="inline-flex items-center gap-1 rounded-xl bg-[#040914]/90 border border-sky-400/15 px-1.5 py-1">
                        <button
                          type="button"
                          disabled={busy || item.creditsBalance <= 0}
                          onClick={() => void handleQuickCredits(item, -1)}
                          aria-label="Remover 1 crédito"
                          className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-2 font-mono text-sm font-bold text-white tabular-nums min-w-[64px] text-center">
                          {item.creditsBalance} cr
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleQuickCredits(item, 5)}
                          aria-label="Adicionar 5 créditos"
                          className="px-2 h-7 flex items-center justify-center rounded-lg text-xs font-semibold text-sky-300 hover:bg-sky-500/15 disabled:opacity-40 cursor-pointer"
                        >
                          +5
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleToggleResellerStatus(item)}
                        className="min-h-[36px] px-3 text-xs font-medium text-slate-200 border border-sky-400/20 hover:border-sky-400/45 rounded-lg vp-smooth cursor-pointer"
                      >
                        {item.status === 'active' ? 'Pausar' : 'Ativar'}
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditReseller(item)}
                        aria-label={`Editar ${item.name}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-300 hover:text-white border border-sky-400/15 hover:border-sky-400/40 rounded-lg cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          void onDeleteReseller(item.id).then(() =>
                            showNotice('Revendedor removido.'),
                          );
                        }}
                        aria-label={`Remover ${item.name}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-400 border border-sky-400/15 hover:border-rose-400/40 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section>
          {plans.length === 0 ? (
            <div className="vp-glass-panel rounded-2xl p-10 text-center space-y-3">
              <p className="text-sm text-slate-300 font-medium">
                Nenhum plano de revenda criado ainda.
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Defina pacotes com quantidade de créditos, valor, prazo em dias e limite de
                aparelhos para padronizar suas vendas.
              </p>
              <button
                type="button"
                onClick={openNewPlan}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl cursor-pointer mt-2"
                style={{ backgroundColor: accent.primary }}
              >
                <Plus className="w-4 h-4" />
                Criar primeiro plano
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {plans.map((plan) => {
                const linkedCount = resellers.filter((r) => r.planId === plan.id).length;
                return (
                  <div
                    key={plan.id}
                    className="vp-glass-panel vp-corner-frame rounded-2xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-display text-lg font-bold text-white truncate">
                            {plan.name}
                          </h3>
                          <p
                            className={`text-xs font-medium mt-0.5 ${
                              plan.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {plan.status === 'active' ? 'Disponível' : 'Pausado'}
                          </p>
                        </div>
                        <p className="font-display text-xl font-bold text-sky-300 tabular-nums shrink-0">
                          {formatCurrencyBrl(plan.priceCents)}
                        </p>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-sky-400/10 text-xs">
                        <div>
                          <p className="text-slate-500">Créditos</p>
                          <p className="font-mono font-semibold text-white tabular-nums mt-0.5">
                            {plan.credits}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Validade</p>
                          <p className="font-mono font-semibold text-white tabular-nums mt-0.5">
                            {plan.durationDays}d
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Limite MAC</p>
                          <p className="font-mono font-semibold text-white tabular-nums mt-0.5">
                            {plan.maxDevices > 0 ? plan.maxDevices : 'Livre'}
                          </p>
                        </div>
                      </div>

                      {plan.notes && (
                        <p className="text-xs text-slate-400 leading-relaxed">{plan.notes}</p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-sky-400/10 flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 tabular-nums">
                        {linkedCount} revendedor(es)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditPlan(plan)}
                          aria-label={`Editar plano ${plan.name}`}
                          className="min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 border border-sky-400/20 hover:border-sky-400/45 rounded-lg cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onDeletePlan(plan.id).then(() => showNotice('Plano removido.'));
                          }}
                          aria-label={`Remover plano ${plan.name}`}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-rose-400 border border-sky-400/15 hover:border-rose-400/40 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Modal: Reseller */}
      {resellerModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitReseller}
            className="w-full max-w-lg vp-glass-elevated rounded-2xl p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-white">
                {editingResellerId ? 'Editar revendedor' : 'Novo revendedor'}
              </h2>
              <button
                type="button"
                onClick={() => setResellerModalOpen(false)}
                aria-label="Fechar"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label htmlFor="res-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome do revendedor
                </label>
                <input
                  id="res-name"
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.RESELLER_NAME_MAX}
                  value={resellerDraft.name}
                  onChange={(e) => setResellerDraft({ ...resellerDraft, name: e.target.value })}
                  placeholder="Ex.: Revenda Central SP"
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="res-contact" className="block text-xs font-medium text-slate-300 mb-1">
                  WhatsApp / Telefone
                </label>
                <input
                  id="res-contact"
                  type="text"
                  maxLength={SCHEMA_LIMITS.RESELLER_CONTACT_MAX}
                  value={resellerDraft.contact}
                  onChange={(e) => setResellerDraft({ ...resellerDraft, contact: e.target.value })}
                  placeholder="(11) 99999-9999"
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="res-email" className="block text-xs font-medium text-slate-300 mb-1">
                  E-mail (opcional)
                </label>
                <input
                  id="res-email"
                  type="email"
                  maxLength={SCHEMA_LIMITS.ACCESS_EMAIL_MAX}
                  value={resellerDraft.email}
                  onChange={(e) => setResellerDraft({ ...resellerDraft, email: e.target.value })}
                  placeholder="contato@revenda.com"
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="res-plan" className="block text-xs font-medium text-slate-300 mb-1">
                  Plano de revenda
                </label>
                <select
                  id="res-plan"
                  value={resellerDraft.planId}
                  onChange={(e) => handleSelectPlanForReseller(e.target.value)}
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                >
                  <option value="">Sem plano vinculado</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.credits} cr · {formatCurrencyBrl(p.priceCents)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="res-credits" className="block text-xs font-medium text-slate-300 mb-1">
                  Saldo de créditos
                </label>
                <input
                  id="res-credits"
                  type="number"
                  min={0}
                  max={10000000}
                  value={resellerDraft.creditsBalance}
                  onChange={(e) =>
                    setResellerDraft({
                      ...resellerDraft,
                      creditsBalance: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="res-expires" className="block text-xs font-medium text-slate-300 mb-1">
                  Vencimento (opcional)
                </label>
                <input
                  id="res-expires"
                  type="date"
                  value={resellerDraft.expiresAt}
                  onChange={(e) =>
                    setResellerDraft({ ...resellerDraft, expiresAt: e.target.value })
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="res-status" className="block text-xs font-medium text-slate-300 mb-1">
                  Status
                </label>
                <select
                  id="res-status"
                  value={resellerDraft.status}
                  onChange={(e) =>
                    setResellerDraft({
                      ...resellerDraft,
                      status: e.target.value === 'paused' ? 'paused' : 'active',
                    })
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                >
                  <option value="active">Ativo</option>
                  <option value="paused">Pausado</option>
                </select>
              </div>

              <div className="sm:col-span-2 pt-3 border-t border-sky-400/15 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
                    <KeyRound className="w-3.5 h-3.5" />
                    Acesso ao Portal do Revendedor
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resellerDraft.accessEnabled !== false}
                      onChange={(e) =>
                        setResellerDraft({ ...resellerDraft, accessEnabled: e.target.checked })
                      }
                      className="rounded border-sky-400/30 bg-[#040914] accent-sky-500"
                    />
                    Login habilitado
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="res-user" className="block text-xs font-medium text-slate-300 mb-1">
                      Usuário (login)
                    </label>
                    <input
                      id="res-user"
                      type="text"
                      maxLength={SCHEMA_LIMITS.RESELLER_USERNAME_MAX}
                      value={resellerDraft.accessUsername ?? ''}
                      onChange={(e) =>
                        setResellerDraft({
                          ...resellerDraft,
                          accessUsername: e.target.value.replace(/\s+/g, '').toLowerCase(),
                        })
                      }
                      placeholder="Ex.: revenda.centro"
                      className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white focus:outline-none focus:border-sky-400/60"
                    />
                  </div>
                  <div>
                    <label htmlFor="res-pass" className="block text-xs font-medium text-slate-300 mb-1">
                      {editingResellerId ? 'Nova senha (só p/ novo usuário)' : 'Senha (mín. 6 dígitos)'}
                    </label>
                    <input
                      id="res-pass"
                      type="password"
                      minLength={6}
                      value={resellerDraft.accessPassword ?? ''}
                      onChange={(e) =>
                        setResellerDraft({ ...resellerDraft, accessPassword: e.target.value })
                      }
                      placeholder={editingResellerId ? 'Deixe vazio para manter' : '••••••••'}
                      className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-amber-300/85 leading-relaxed">
                  Regra da carteira: cada MAC cadastrado pelo revendedor desconta 1 crédito. Se o
                  MAC for excluído (pelo revendedor ou admin), o crédito não retorna à carteira.
                </p>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="res-notes" className="block text-xs font-medium text-slate-300 mb-1">
                  Observações
                </label>
                <textarea
                  id="res-notes"
                  rows={2}
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={resellerDraft.notes}
                  onChange={(e) => setResellerDraft({ ...resellerDraft, notes: e.target.value })}
                  className="w-full bg-[#040914] border border-sky-400/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-400/60 resize-none"
                />
              </div>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-400" role="alert">
                {errorMsg}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResellerModalOpen(false)}
                className="min-h-[42px] px-4 text-xs font-medium text-slate-300 border border-sky-400/20 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingReseller}
                className="min-h-[42px] px-5 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {savingReseller ? 'Salvando...' : editingResellerId ? 'Salvar alterações' : 'Cadastrar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Reseller Plan */}
      {planModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitPlan}
            className="w-full max-w-lg vp-glass-elevated rounded-2xl p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-white">
                {editingPlanId ? 'Editar plano de revenda' : 'Novo plano de revenda'}
              </h2>
              <button
                type="button"
                onClick={() => setPlanModalOpen(false)}
                aria-label="Fechar"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label htmlFor="plan-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome do plano
                </label>
                <input
                  id="plan-name"
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.RESELLER_PLAN_NAME_MAX}
                  value={planDraft.name}
                  onChange={(e) => setPlanDraft({ ...planDraft, name: e.target.value })}
                  placeholder="Ex.: Revenda Starter 20 créditos"
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="plan-price" className="block text-xs font-medium text-slate-300 mb-1">
                  Valor (R$)
                </label>
                <input
                  id="plan-price"
                  type="text"
                  inputMode="decimal"
                  required
                  value={planPriceInput}
                  onChange={(e) => setPlanPriceInput(e.target.value)}
                  placeholder="150,00"
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="plan-credits" className="block text-xs font-medium text-slate-300 mb-1">
                  Quantidade de créditos
                </label>
                <input
                  id="plan-credits"
                  type="number"
                  min={0}
                  max={1000000}
                  required
                  value={planDraft.credits}
                  onChange={(e) =>
                    setPlanDraft({
                      ...planDraft,
                      credits: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="plan-days" className="block text-xs font-medium text-slate-300 mb-1">
                  Validade (dias)
                </label>
                <input
                  id="plan-days"
                  type="number"
                  min={1}
                  max={3650}
                  required
                  value={planDraft.durationDays}
                  onChange={(e) =>
                    setPlanDraft({
                      ...planDraft,
                      durationDays: Math.max(1, Math.trunc(Number(e.target.value) || 30)),
                    })
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div>
                <label htmlFor="plan-max" className="block text-xs font-medium text-slate-300 mb-1">
                  Limite de aparelhos (0 = livre)
                </label>
                <input
                  id="plan-max"
                  type="number"
                  min={0}
                  max={1000000}
                  value={planDraft.maxDevices}
                  onChange={(e) =>
                    setPlanDraft({
                      ...planDraft,
                      maxDevices: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-sky-400/60"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="plan-status" className="block text-xs font-medium text-slate-300 mb-1">
                  Status do plano
                </label>
                <select
                  id="plan-status"
                  value={planDraft.status}
                  onChange={(e) =>
                    setPlanDraft({
                      ...planDraft,
                      status: e.target.value === 'paused' ? 'paused' : 'active',
                    })
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                >
                  <option value="active">Disponível</option>
                  <option value="paused">Pausado</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="plan-notes" className="block text-xs font-medium text-slate-300 mb-1">
                  Descrição / condições
                </label>
                <textarea
                  id="plan-notes"
                  rows={2}
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={planDraft.notes}
                  onChange={(e) => setPlanDraft({ ...planDraft, notes: e.target.value })}
                  placeholder="Ex.: Inclui suporte prioritário e renovação mensal."
                  className="w-full bg-[#040914] border border-sky-400/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-400/60 resize-none"
                />
              </div>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-400" role="alert">
                {errorMsg}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPlanModalOpen(false)}
                className="min-h-[42px] px-4 text-xs font-medium text-slate-300 border border-sky-400/20 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingPlan}
                className="min-h-[42px] px-5 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {savingPlan ? 'Salvando...' : editingPlanId ? 'Salvar plano' : 'Criar plano'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
