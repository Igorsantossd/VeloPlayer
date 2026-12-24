import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  SCHEMA_LIMITS,
  type ClientDevice,
  type MercadoPagoConfig,
  type PixPaymentRecord,
  type PixPaymentStatus,
  type WorkspaceBranding,
} from '../types';
import type { GeneratePixDraft, MercadoPagoConfigDraft } from '../hooks/useWorkspace';
import {
  buildPixQrDataUrl,
  DEFAULT_NATIVE_API_BASE,
  formatCurrencyBrl,
  getEffectiveAdminApiBase,
  getSavedApiBaseOverride,
  normalizePublicApiBase,
  parseBrlToCents,
  saveApiBaseOverride,
  testMercadoPagoToken,
} from '../lib/mercadoPago';
import { formatIsoPtBr, sanitizeQuotaMessage } from '../lib/validators';

interface PixPaymentsViewProps {
  branding: WorkspaceBranding;
  devices: ClientDevice[];
  mercadoPagoConfig: MercadoPagoConfig;
  pixPayments: PixPaymentRecord[];
  initialDeviceId?: string | null;
  onConsumeInitialDevice?: () => void;
  onSaveConfig: (draft: MercadoPagoConfigDraft) => Promise<void>;
  onGeneratePix: (draft: GeneratePixDraft) => Promise<PixPaymentRecord>;
  onSyncPayment: (
    payment: PixPaymentRecord,
  ) => Promise<{ status: PixPaymentStatus; renewed: boolean; newExpiresAt: string }>;
  onCancelPayment: (payment: PixPaymentRecord) => Promise<void>;
  onDeletePayment: (paymentId: string) => Promise<void>;
}

const STATUS_META: Record<PixPaymentStatus, { label: string; className: string }> = {
  pending: { label: 'Aguardando', className: 'text-amber-400' },
  approved: { label: 'Confirmado', className: 'text-emerald-400' },
  cancelled: { label: 'Cancelado', className: 'text-slate-400' },
  expired: { label: 'Expirado', className: 'text-rose-400' },
  rejected: { label: 'Recusado', className: 'text-rose-400' },
};

const MONTH_MULTIPLIERS = [
  { mult: 1, label: '1 mês' },
  { mult: 2, label: '2 meses' },
  { mult: 3, label: '3 meses' },
  { mult: 6, label: '6 meses' },
  { mult: 12, label: '12 meses' },
];

type HistoryFilter = 'all' | 'pending' | 'approved' | 'closed';

function formatBrlInput(cents: number): string {
  const safe = Number.isFinite(cents) && cents > 0 ? cents / 100 : 30;
  return safe.toFixed(2).replace('.', ',');
}

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  if (!expiresAtIso) return '';
  const target = Date.parse(expiresAtIso);
  if (!Number.isFinite(target)) return '';
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) return 'Expirado';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function PixPaymentsView({
  branding,
  devices,
  mercadoPagoConfig,
  pixPayments,
  initialDeviceId,
  onConsumeInitialDevice,
  onSaveConfig,
  onGeneratePix,
  onSyncPayment,
  onCancelPayment,
  onDeletePayment,
}: PixPaymentsViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;

  const [subTab, setSubTab] = useState<'charges' | 'config'>('charges');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');

  // Mercado Pago credentials form state
  const [enabled, setEnabled] = useState(Boolean(mercadoPagoConfig.enabled));
  const [accessToken, setAccessToken] = useState(mercadoPagoConfig.accessToken);
  const [publicKey, setPublicKey] = useState(mercadoPagoConfig.publicKey);
  const [webhookSecret, setWebhookSecret] = useState(mercadoPagoConfig.webhookSecret);
  const [planTitle, setPlanTitle] = useState(mercadoPagoConfig.planTitle || 'Pacote Mensal');
  const [priceInput, setPriceInput] = useState(formatBrlInput(mercadoPagoConfig.monthlyPriceCents));
  const [monthlyDays, setMonthlyDays] = useState(String(mercadoPagoConfig.monthlyDays || 30));
  const [payerEmail, setPayerEmail] = useState(mercadoPagoConfig.payerEmail || '');
  const [serverUrlInput, setServerUrlInput] = useState(() => getSavedApiBaseOverride());
  const [showToken, setShowToken] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingToken, setTestingToken] = useState(false);
  const [configError, setConfigError] = useState('');
  const [configSuccess, setConfigSuccess] = useState('');

  // Generate PIX form state
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [selectedMult, setSelectedMult] = useState(1);
  const [customPlanTitle, setCustomPlanTitle] = useState('Pacote Mensal');
  const [customPriceInput, setCustomPriceInput] = useState(formatBrlInput(mercadoPagoConfig.monthlyPriceCents));
  const [customDaysInput, setCustomDaysInput] = useState(String(mercadoPagoConfig.monthlyDays || 30));
  const [customPayerEmail, setCustomPayerEmail] = useState(mercadoPagoConfig.payerEmail || '');
  const [customPayerName, setCustomPayerName] = useState('');
  const [customPayerCpf, setCustomPayerCpf] = useState('');
  const [generating, setGenerating] = useState(false);
  const [chargeError, setChargeError] = useState('');
  const [chargeFeedback, setChargeFeedback] = useState('');

  // Active QR modal
  const [activePaymentId, setActivePaymentId] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setEnabled(Boolean(mercadoPagoConfig.enabled));
    setAccessToken(mercadoPagoConfig.accessToken);
    setPublicKey(mercadoPagoConfig.publicKey);
    setWebhookSecret(mercadoPagoConfig.webhookSecret);
    setPlanTitle(mercadoPagoConfig.planTitle || 'Pacote Mensal');
    setPriceInput(formatBrlInput(mercadoPagoConfig.monthlyPriceCents));
    setMonthlyDays(String(mercadoPagoConfig.monthlyDays || 30));
    setPayerEmail(mercadoPagoConfig.payerEmail || '');
    setCustomPlanTitle(mercadoPagoConfig.planTitle || 'Pacote Mensal');
    setCustomPriceInput(formatBrlInput(mercadoPagoConfig.monthlyPriceCents * selectedMult));
    setCustomDaysInput(String((mercadoPagoConfig.monthlyDays || 30) * selectedMult));
    setCustomPayerEmail((prev) => prev || mercadoPagoConfig.payerEmail || '');
  }, [mercadoPagoConfig, selectedMult]);

  // If navigated from DevicesView with a pre-selected client
  useEffect(() => {
    if (!initialDeviceId) return;
    setSelectedDeviceId(initialDeviceId);
    setSubTab('charges');
    onConsumeInitialDevice?.();
  }, [initialDeviceId, onConsumeInitialDevice]);

  // Default first device if none selected
  useEffect(() => {
    if (!selectedDeviceId && devices.length > 0) {
      setSelectedDeviceId(devices[0].id);
    }
  }, [devices, selectedDeviceId]);

  // Live countdown ticker only when modal is open or pending PIX exist
  const activePayment = useMemo(
    () => (activePaymentId ? pixPayments.find((p) => p.id === activePaymentId) ?? null : null),
    [activePaymentId, pixPayments],
  );

  useEffect(() => {
    if (!activePayment || activePayment.status !== 'pending') return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activePayment]);

  const webhookUrl = useMemo(() => {
    const rawOrigin =
      serverUrlInput.trim() ||
      getEffectiveAdminApiBase() ||
      (typeof window !== 'undefined' ? window.location.origin : '');
    const publicOrigin = normalizePublicApiBase(rawOrigin);
    return `${publicOrigin}/api/mercadopago/webhook`;
  }, [serverUrlInput]);

  const hasToken = Boolean(mercadoPagoConfig.accessToken.trim());

  const stats = useMemo(() => {
    let approvedCents = 0;
    let pendingCount = 0;
    let renewedCount = 0;
    for (const p of pixPayments) {
      if (p.status === 'approved') approvedCents += p.amountCents;
      if (p.status === 'pending') pendingCount += 1;
      if (p.renewedApplied) renewedCount += 1;
    }
    return { approvedCents, pendingCount, renewedCount };
  }, [pixPayments]);

  const filteredHistory = useMemo(() => {
    return pixPayments.filter((p) => {
      if (historyFilter === 'pending') return p.status === 'pending';
      if (historyFilter === 'approved') return p.status === 'approved';
      if (historyFilter === 'closed') {
        return p.status === 'cancelled' || p.status === 'expired' || p.status === 'rejected';
      }
      return true;
    });
  }, [pixPayments, historyFilter]);

  const applyMultiplier = (mult: number) => {
    setSelectedMult(mult);
    const baseCents = mercadoPagoConfig.monthlyPriceCents || 3000;
    const baseDays = mercadoPagoConfig.monthlyDays || 30;
    setCustomPriceInput(formatBrlInput(baseCents * mult));
    setCustomDaysInput(String(baseDays * mult));
    setCustomPlanTitle(
      mult === 1
        ? mercadoPagoConfig.planTitle || 'Pacote Mensal'
        : `Pacote ${mult} meses`,
    );
  };

  const handleCopy = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setChargeFeedback('Não foi possível copiar automaticamente.');
    }
  };

  const handleTestToken = async () => {
    setConfigError('');
    setConfigSuccess('');
    const candidate = accessToken.trim();
    if (!candidate) {
      setConfigError('Cole o Access Token do Mercado Pago antes de testar.');
      return;
    }
    const urlResult = saveApiBaseOverride(serverUrlInput);
    if (!urlResult.ok) {
      setConfigError(urlResult.error || 'Endereço do servidor inválido.');
      return;
    }
    setServerUrlInput(urlResult.value);
    setTestingToken(true);
    try {
      const info = await testMercadoPagoToken(candidate);
      setConfigSuccess(
        `Token válido! Conta conectada: ${info.nickname || info.email || info.accountId} (${info.siteId || 'MLB'}).`,
      );
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Token inválido ou sem acesso.');
    } finally {
      setTestingToken(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigError('');
    setConfigSuccess('');
    const cents = parseBrlToCents(priceInput);
    const days = /^\d+$/.test(monthlyDays.trim()) ? parseInt(monthlyDays.trim(), 10) : 0;

    const urlResult = saveApiBaseOverride(serverUrlInput);
    if (!urlResult.ok) {
      setConfigError(urlResult.error || 'Endereço do servidor inválido.');
      return;
    }
    setServerUrlInput(urlResult.value);

    setSavingConfig(true);
    try {
      await onSaveConfig({
        enabled,
        accessToken,
        publicKey,
        webhookSecret,
        planTitle,
        monthlyPriceCents: cents,
        monthlyDays: days,
        payerEmail,
      });
      setConfigSuccess('Credenciais do Mercado Pago e pacote mensal salvos com sucesso.');
    } catch (err) {
      setConfigError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const handleGeneratePix = async (e: React.FormEvent) => {
    e.preventDefault();
    setChargeError('');
    setChargeFeedback('');

    if (!hasToken) {
      setChargeError('Configure seu Access Token do Mercado Pago na aba Credenciais.');
      setSubTab('config');
      return;
    }
    if (!selectedDeviceId) {
      setChargeError('Selecione um cliente/dispositivo cadastrado para gerar o PIX.');
      return;
    }
    const amountCents = parseBrlToCents(customPriceInput);
    const daysToAdd = /^\d+$/.test(customDaysInput.trim())
      ? parseInt(customDaysInput.trim(), 10)
      : 0;

    setGenerating(true);
    try {
      const created = await onGeneratePix({
        deviceId: selectedDeviceId,
        planTitle: customPlanTitle,
        amountCents,
        daysToAdd,
        payerEmail: customPayerEmail,
        payerName: customPayerName || undefined,
        payerCpf: customPayerCpf || undefined,
      });
      setActivePaymentId(created.id);
      setChargeFeedback('QR Code PIX gerado! A renovação ocorrerá automaticamente assim que pago.');
    } catch (err) {
      setChargeError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleManualCheck = async (payment: PixPaymentRecord) => {
    setCheckingId(payment.id);
    setChargeFeedback('');
    setChargeError('');
    try {
      const result = await onSyncPayment(payment);
      if (result.status === 'approved' && result.renewed) {
        setChargeFeedback(
          `Pagamento confirmado! ${payment.clientName} renovado automaticamente até ${formatIsoPtBr(result.newExpiresAt)}.`,
        );
      } else if (result.status === 'pending') {
        setChargeFeedback(`PIX de ${payment.clientName} ainda aguardando pagamento.`);
      } else {
        setChargeFeedback(
          `Status atualizado: ${STATUS_META[result.status]?.label ?? result.status}.`,
        );
      }
    } catch (err) {
      setChargeError(err instanceof Error ? err.message : 'Falha ao consultar o Mercado Pago.');
    } finally {
      setCheckingId(null);
    }
  };

  const handleCancel = async (payment: PixPaymentRecord) => {
    setCancellingId(payment.id);
    setChargeError('');
    try {
      await onCancelPayment(payment);
      setChargeFeedback('Cobrança PIX cancelada.');
    } catch (err) {
      setChargeError(err instanceof Error ? err.message : 'Não foi possível cancelar a cobrança.');
    } finally {
      setCancellingId(null);
    }
  };

  const handleDelete = async (paymentId: string) => {
    try {
      await onDeletePayment(paymentId);
      if (activePaymentId === paymentId) setActivePaymentId(null);
    } catch (err) {
      setChargeError(sanitizeQuotaMessage(err));
    }
  };

  const selectedDevice = devices.find((d) => d.id === selectedDeviceId) ?? null;

  const buildShareText = (p: PixPaymentRecord) =>
    [
      `${branding.appName} — Renovação ${p.planTitle}`,
      `Cliente: ${p.clientName} (${p.macAddress})`,
      `Valor: ${formatCurrencyBrl(p.amountCents)} (+${p.daysToAdd} dias)`,
      p.qrCode ? `\nPIX Copia e Cola:\n${p.qrCode}` : '',
      p.ticketUrl ? `\nLink do QR Code: ${p.ticketUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            PIX Automático
          </h1>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Gere QR Codes reais via API do Mercado Pago e libere automaticamente a mensalidade de
            cada cliente assim que o pagamento for confirmado.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#121620] border border-[#232A3B] rounded-lg shrink-0 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setSubTab('charges')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
              subTab === 'charges' ? 'bg-[#1F2637] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            Cobranças PIX
          </button>
          <button
            type="button"
            onClick={() => setSubTab('config')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
              subTab === 'config' ? 'bg-[#1F2637] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Credenciais &amp; Pacote
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#232A3B] border border-[#232A3B] rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">Recebido (PIX)</p>
          <p className="font-display text-2xl font-bold text-emerald-400 mt-2 tabular-nums">
            {formatCurrencyBrl(stats.approvedCents)}
          </p>
        </div>
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">Aguardando pagamento</p>
          <p className="font-display text-2xl font-bold text-amber-400 mt-2 tabular-nums">
            {stats.pendingCount}
          </p>
        </div>
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">Renovações automáticas</p>
          <p className="font-display text-2xl font-bold text-cyan-300 mt-2 tabular-nums">
            {stats.renewedCount}
          </p>
        </div>
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">Pacote mensal padrão</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white mt-2 tabular-nums">
            {formatCurrencyBrl(mercadoPagoConfig.monthlyPriceCents)}
            <span className="text-xs font-normal text-slate-400 ml-1.5">
              /{mercadoPagoConfig.monthlyDays}d
            </span>
          </p>
        </div>
      </div>

      {!hasToken && subTab === 'charges' && (
        <div className="bg-[#121620] border border-amber-500/40 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-slate-300 space-y-1">
              <p className="font-semibold text-white">Conecte seu Access Token do Mercado Pago</p>
              <p className="text-slate-400">
                Cadastre suas credenciais de produção (ou teste) na aba Credenciais &amp; Pacote
                para começar a gerar QR Codes reais com liberação automática.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('config')}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            Configurar agora
          </button>
        </div>
      )}

      {subTab === 'config' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveConfig}
            className="lg:col-span-7 bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 space-y-5"
          >
            <label className="flex items-start justify-between gap-4 p-3.5 rounded-lg bg-[#0B0E14] border border-[#232A3B] cursor-pointer">
              <div>
                <p className="text-sm font-semibold text-white">Ativar cobrança PIX automática</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Confirma automaticamente pagamentos pendentes e estende a validade no APK do
                  cliente.
                </p>
              </div>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="mt-1 h-5 w-5 rounded border-slate-600 bg-[#121620] shrink-0 cursor-pointer"
              />
            </label>

            <div>
              <label
                htmlFor="mp-access-token"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Access Token (Mercado Pago)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    id="mp-access-token"
                    type={showToken ? 'text' : 'password'}
                    autoComplete="off"
                    maxLength={SCHEMA_LIMITS.MP_TOKEN_MAX}
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="APP_USR-..."
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg pl-3 pr-10 py-2.5 text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    aria-label={showToken ? 'Ocultar token' : 'Mostrar token'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleTestToken()}
                  disabled={testingToken || !accessToken.trim()}
                  className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {testingToken ? 'Testando...' : 'Testar token'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Suas credenciais ficam protegidas exclusivamente na sua conta de administrador e
                nunca são enviadas aos aplicativos dos clientes.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="mp-public-key"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Public Key (opcional)
                </label>
                <input
                  id="mp-public-key"
                  type="text"
                  autoComplete="off"
                  maxLength={SCHEMA_LIMITS.MP_PUBLIC_KEY_MAX}
                  value={publicKey}
                  onChange={(e) => setPublicKey(e.target.value)}
                  placeholder="APP_USR-..."
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="mp-webhook-secret"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Assinatura Webhook (opcional)
                </label>
                <input
                  id="mp-webhook-secret"
                  type="password"
                  autoComplete="off"
                  maxLength={SCHEMA_LIMITS.MP_WEBHOOK_SECRET_MAX}
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  placeholder="Chave secreta de notificação"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#232A3B] pt-4 space-y-4">
              <p className="text-xs font-semibold text-slate-200">Pacote mensal padrão</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-3">
                  <label
                    htmlFor="mp-plan-title"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Nome do pacote
                  </label>
                  <input
                    id="mp-plan-title"
                    type="text"
                    required
                    maxLength={SCHEMA_LIMITS.MP_PLAN_TITLE_MAX}
                    value={planTitle}
                    onChange={(e) => setPlanTitle(e.target.value)}
                    placeholder="Pacote Mensal"
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mp-price"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Valor mensal (R$)
                  </label>
                  <input
                    id="mp-price"
                    type="text"
                    required
                    inputMode="decimal"
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    placeholder="30,00"
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mp-days"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Dias liberados
                  </label>
                  <input
                    id="mp-days"
                    type="number"
                    required
                    min={1}
                    max={3650}
                    value={monthlyDays}
                    onChange={(e) => setMonthlyDays(e.target.value)}
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mp-payer-email"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    E-mail padrão (pagador)
                  </label>
                  <input
                    id="mp-payer-email"
                    type="email"
                    maxLength={SCHEMA_LIMITS.MP_PAYER_EMAIL_MAX}
                    value={payerEmail}
                    onChange={(e) => setPayerEmail(e.target.value)}
                    placeholder="pagador@exemplo.com"
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-[#232A3B] pt-4 space-y-2">
              <label
                htmlFor="mp-api-base-url"
                className="block text-xs font-medium text-slate-300"
              >
                Endereço do servidor PIX (opcional — usado no APK)
              </label>
              <input
                id="mp-api-base-url"
                type="url"
                inputMode="url"
                maxLength={SCHEMA_LIMITS.PIX_API_URL_MAX}
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder={DEFAULT_NATIVE_API_BASE}
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none"
              />
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Deixe em branco para usar automaticamente o servidor padrão. Preencha apenas se
                hospedar o backend em outro domínio HTTPS.
              </p>
            </div>

            {configError && (
              <div
                className="flex items-start gap-2 text-xs text-rose-300 bg-rose-950/50 border border-rose-500/35 rounded-lg p-3"
                role="alert"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{configError}</span>
              </div>
            )}

            {configSuccess && (
              <div
                className="flex items-start gap-2 text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-500/35 rounded-lg p-3"
                role="status"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{configSuccess}</span>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingConfig}
                className="min-h-[42px] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {savingConfig ? 'Salvando...' : 'Salvar credenciais e pacote'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#121620] border border-[#232A3B] rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Como configurar no Mercado Pago
              </div>
              <ol className="text-xs text-slate-300 space-y-2.5 list-decimal list-inside leading-relaxed">
                <li>
                  Acesse o painel de desenvolvedores do <strong>Mercado Pago</strong> e abra sua
                  aplicação (ou crie uma com Checkout Transparente / PIX).
                </li>
                <li>
                  Copie o <strong>Access Token de Produção</strong> (começa com{' '}
                  <span className="font-mono text-white">APP_USR-</span>) e cole ao lado.
                </li>
                <li>
                  Clique em <strong>Testar token</strong> para validar a conta antes de salvar.
                </li>
                <li>
                  Opcionalmente, cadastre a URL de Webhook abaixo no Mercado Pago (evento{' '}
                  <span className="font-mono text-white">Pagamentos</span>):
                </li>
              </ol>

              <div className="bg-[#0B0E14] border border-[#232A3B] rounded-lg p-3 flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-sky-300 break-all">{webhookUrl}</span>
                <button
                  type="button"
                  onClick={() => void handleCopy(webhookUrl, 'webhook')}
                  aria-label="Copiar URL de Webhook"
                  className="p-2 text-slate-400 hover:text-white shrink-0 cursor-pointer"
                >
                  {copiedKey === 'webhook' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Enquanto este painel estiver aberto, todas as cobranças pendentes também são
                verificadas automaticamente a cada 12 segundos diretamente na API oficial do Mercado
                Pago — renovando o cliente e desbloqueando o APK no instante em que o PIX cai.
              </p>
            </div>
          </div>
        </div>
      )}

      {subTab === 'charges' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Generate PIX form */}
          <form
            onSubmit={handleGeneratePix}
            className="xl:col-span-5 bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Gerar cobrança PIX
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Escolha o cliente e o pacote. Ao pagar, a licença será renovada sozinha.
              </p>
            </div>

            <div>
              <label
                htmlFor="pix-device"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Cliente / Dispositivo
              </label>
              <select
                id="pix-device"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                required
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none"
              >
                {devices.length === 0 ? (
                  <option value="">Cadastre um dispositivo primeiro</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.clientName} · {d.macAddress}
                    </option>
                  ))
                )}
              </select>
              {selectedDevice && (
                <p className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                  Validade atual: {formatIsoPtBr(selectedDevice.expiresAt)}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-300">Período rápido</p>
              <div className="flex flex-wrap gap-1.5">
                {MONTH_MULTIPLIERS.map(({ mult, label }) => (
                  <button
                    key={mult}
                    type="button"
                    onClick={() => applyMultiplier(mult)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      selectedMult === mult
                        ? 'text-white border-sky-400/70 bg-sky-500/15'
                        : 'text-slate-300 bg-[#0B0E14] border-[#232A3B] hover:border-slate-500'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="pix-plan-title"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Descrição do pacote
              </label>
              <input
                id="pix-plan-title"
                type="text"
                required
                maxLength={SCHEMA_LIMITS.MP_PLAN_TITLE_MAX}
                value={customPlanTitle}
                onChange={(e) => setCustomPlanTitle(e.target.value)}
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="pix-amount"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Valor (R$)
                </label>
                <input
                  id="pix-amount"
                  type="text"
                  required
                  inputMode="decimal"
                  value={customPriceInput}
                  onChange={(e) => setCustomPriceInput(e.target.value)}
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-white tabular-nums focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="pix-days"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Dias a liberar
                </label>
                <input
                  id="pix-days"
                  type="number"
                  required
                  min={1}
                  max={3650}
                  value={customDaysInput}
                  onChange={(e) => setCustomDaysInput(e.target.value)}
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-white tabular-nums focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="pix-email"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                E-mail do cliente (obrigatório na API Mercado Pago)
              </label>
              <input
                id="pix-email"
                type="email"
                maxLength={SCHEMA_LIMITS.MP_PAYER_EMAIL_MAX}
                value={customPayerEmail}
                onChange={(e) => setCustomPayerEmail(e.target.value)}
                placeholder="cliente@email.com (diferente da sua conta MP)"
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:outline-none"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Use um e-mail diferente do e-mail da sua conta Mercado Pago vendedora.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="pix-payer-name"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Nome do pagador (opcional)
                </label>
                <input
                  id="pix-payer-name"
                  type="text"
                  maxLength={80}
                  value={customPayerName}
                  onChange={(e) => setCustomPayerName(e.target.value)}
                  placeholder="Nome completo"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="pix-payer-cpf"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  CPF / CNPJ (opcional)
                </label>
                <input
                  id="pix-payer-cpf"
                  type="text"
                  inputMode="numeric"
                  maxLength={18}
                  value={customPayerCpf}
                  onChange={(e) => setCustomPayerCpf(e.target.value)}
                  placeholder="Somente números"
                  className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none"
                />
              </div>
            </div>

            {chargeError && (
              <div
                className="flex items-start gap-2 text-xs text-rose-300 bg-rose-950/50 border border-rose-500/35 rounded-lg p-3"
                role="alert"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{chargeError}</span>
              </div>
            )}

            {chargeFeedback && (
              <div
                className="flex items-start gap-2 text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-500/35 rounded-lg p-3"
                role="status"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{chargeFeedback}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={generating || devices.length === 0}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <QrCode className="w-4 h-4" />
              {generating ? 'Gerando QR Code...' : 'Gerar QR Code PIX'}
            </button>
          </form>

          {/* Payment history */}
          <div className="xl:col-span-7 bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#232A3B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Histórico de cobranças PIX
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Cobranças pendentes são monitoradas automaticamente a cada 12 segundos.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-[#232A3B] rounded-lg overflow-x-auto">
                {(
                  [
                    ['all', 'Todos'],
                    ['pending', 'Aguardando'],
                    ['approved', 'Confirmados'],
                    ['closed', 'Fechados'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setHistoryFilter(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                      historyFilter === key
                        ? 'bg-[#1F2637] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-400">
                {pixPayments.length === 0
                  ? 'Nenhuma cobrança PIX gerada ainda.'
                  : 'Nenhuma cobrança encontrada neste filtro.'}
              </div>
            ) : (
              <div className="divide-y divide-[#232A3B]">
                {filteredHistory.map((p) => {
                  const meta = STATUS_META[p.status] ?? STATUS_META.pending;
                  return (
                    <div
                      key={p.id}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-medium text-white truncate">{p.clientName}</p>
                          <span className={`text-xs font-semibold ${meta.className}`}>
                            {meta.label}
                          </span>
                          {p.renewedApplied && p.newExpiresAt && (
                            <span className="text-[11px] font-mono text-emerald-400/90 tabular-nums">
                              → {formatIsoPtBr(p.newExpiresAt)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums truncate">
                          {p.macAddress} · {formatCurrencyBrl(p.amountCents)} · +{p.daysToAdd}d · #
                          {p.mpPaymentId}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setNowMs(Date.now());
                            setActivePaymentId(p.id);
                          }}
                          className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          QR
                        </button>
                        {p.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void handleManualCheck(p)}
                            disabled={checkingId === p.id}
                            aria-label="Verificar pagamento agora"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-sky-300 bg-[#0B0E14] border border-[#232A3B] hover:border-sky-500/50 rounded-lg disabled:opacity-50 cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${checkingId === p.id ? 'animate-spin' : ''}`}
                            />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDelete(p.id)}
                          aria-label="Excluir registro"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-400 bg-[#0B0E14] border border-[#232A3B] rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* QR Code Live Modal */}
      {activePayment && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pix-modal-title"
        >
          <div className="w-full max-w-md bg-[#121620] border border-[#232A3B] rounded-2xl overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#232A3B]">
              <div className="min-w-0">
                <h2 id="pix-modal-title" className="font-display text-base font-bold text-white truncate">
                  {activePayment.clientName}
                </h2>
                <p className="text-xs font-mono text-slate-400 tabular-nums">
                  {activePayment.macAddress} · #{activePayment.mpPaymentId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivePaymentId(null)}
                aria-label="Fechar QR Code"
                className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-center">
              <div className="flex items-center justify-center gap-2 text-sm font-semibold">
                {activePayment.status === 'approved' ? (
                  <>
                    <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    <span className="text-emerald-400">
                      Pagamento confirmado · Renovado até {formatIsoPtBr(activePayment.newExpiresAt)}
                    </span>
                  </>
                ) : activePayment.status === 'pending' ? (
                  <>
                    <Clock className="w-4 h-4 text-amber-400 animate-pulse" />
                    <span className="text-amber-300">
                      Aguardando PIX
                      {activePayment.expiresAtIso
                        ? ` · ${formatCountdown(activePayment.expiresAtIso, nowMs)}`
                        : ''}
                    </span>
                  </>
                ) : (
                  <span className={STATUS_META[activePayment.status].className}>
                    {STATUS_META[activePayment.status].label}
                  </span>
                )}
              </div>

              <div className="text-2xl font-display font-bold text-white tabular-nums">
                {formatCurrencyBrl(activePayment.amountCents)}
                <span className="text-xs font-normal text-slate-400 ml-2">
                  (+{activePayment.daysToAdd} dias)
                </span>
              </div>

              {buildPixQrDataUrl(activePayment.qrCodeBase64) ? (
                <div className="inline-block bg-white p-3 rounded-xl">
                  <img
                    src={buildPixQrDataUrl(activePayment.qrCodeBase64)}
                    alt="QR Code PIX Mercado Pago"
                    className="w-52 h-52 object-contain mx-auto"
                  />
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#0B0E14] border border-[#232A3B] text-xs text-slate-400">
                  Imagem do QR Code indisponível. Use o código Copia e Cola abaixo.
                </div>
              )}

              {activePayment.qrCode && (
                <div className="text-left space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-400">PIX Copia e Cola</p>
                  <div className="bg-[#0B0E14] border border-[#232A3B] rounded-lg p-3 text-[11px] font-mono text-slate-200 break-all max-h-24 overflow-y-auto">
                    {activePayment.qrCode}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleCopy(activePayment.qrCode, 'qr')}
                  disabled={!activePayment.qrCode}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: accent.primary }}
                >
                  {copiedKey === 'qr' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copiedKey === 'qr' ? 'Copiado!' : 'Copiar PIX'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(buildShareText(activePayment), 'share')}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer"
                >
                  {copiedKey === 'share' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  {copiedKey === 'share' ? 'Mensagem copiada' : 'Copiar p/ WhatsApp'}
                </button>
              </div>

              {activePayment.status === 'pending' && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#232A3B]">
                  <button
                    type="button"
                    onClick={() => void handleManualCheck(activePayment)}
                    disabled={checkingId === activePayment.id}
                    className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-300 bg-[#0B0E14] border border-[#232A3B] hover:border-sky-500/40 rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${checkingId === activePayment.id ? 'animate-spin' : ''}`}
                    />
                    {checkingId === activePayment.id ? 'Verificando...' : 'Verificar agora'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCancel(activePayment)}
                    disabled={cancellingId === activePayment.id}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-300 bg-[#0B0E14] border border-[#232A3B] hover:border-rose-500/40 rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
