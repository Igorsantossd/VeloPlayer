import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import { ACCENT_PRESETS, type AccentKey, type DeviceConfigRecord } from '../types';
import type { DeviceIdentity } from '../lib/deviceIdentity';
import {
  buildPixQrDataUrl,
  createClientSelfServicePix,
  fetchClientSelfServicePixStatus,
  formatCurrencyBrl,
  type ClientPixOfferResponse,
  type ClientSelfPixCreateResponse,
} from '../lib/mercadoPago';
import { formatIsoPtBr } from '../lib/validators';

interface ClientPixModalProps {
  config?: DeviceConfigRecord | null;
  firstAccessOffer?: ClientPixOfferResponse | null;
  deviceIdentity: DeviceIdentity;
  onClose: () => void;
  onPaymentApproved: (newExpiresAt: string, isNewDevice: boolean) => void;
}

const MONTH_OPTIONS = [1, 2, 3, 6, 12];

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const target = Date.parse(expiresAtIso);
  if (!Number.isFinite(target)) return '';
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) return 'Expirado';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ClientPixModal({
  config,
  firstAccessOffer,
  deviceIdentity,
  onClose,
  onPaymentApproved,
}: ClientPixModalProps) {
  const isFirstAccess = !config && Boolean(firstAccessOffer);
  const rawAccent = (config?.accentColor ?? firstAccessOffer?.accentColor ?? 'amber') as AccentKey;
  const accent = ACCENT_PRESETS[rawAccent] ?? ACCENT_PRESETS.amber;
  const basePriceCents = config?.pixMonthlyPriceCents ?? firstAccessOffer?.monthlyPriceCents ?? 3000;
  const baseDays = config?.pixMonthlyDays ?? firstAccessOffer?.monthlyDays ?? 30;
  const apiBaseUrl = config?.pixApiBaseUrl ?? '';
  const ownerId = config?.ownerId ?? firstAccessOffer?.ownerId ?? '';

  const [months, setMonths] = useState(1);
  const [clientName, setClientName] = useState('');
  const [payerEmail, setPayerEmail] = useState('');
  const [payerCpf, setPayerCpf] = useState('');
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [payment, setPayment] = useState<ClientSelfPixCreateResponse | null>(null);
  const [status, setStatus] = useState<'pending' | 'approved' | 'expired' | 'cancelled' | 'rejected'>(
    'pending',
  );
  const [approvedUntil, setApprovedUntil] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const handleGenerate = async () => {
    setError('');
    setCreating(true);
    try {
      const created = await createClientSelfServicePix(apiBaseUrl, {
        macAddress: deviceIdentity.macAddress,
        deviceKey: deviceIdentity.deviceKey,
        months,
        payerEmail: payerEmail.trim() || undefined,
        clientName: clientName.trim() || undefined,
        payerCpf: payerCpf.trim() || undefined,
        ownerId: ownerId || undefined,
      });
      setPayment(created);
      setStatus('pending');
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível gerar o QR Code PIX agora.');
    } finally {
      setCreating(false);
    }
  };

  const checkStatus = async (silent = false) => {
    if (!payment || status === 'approved') return;
    if (!silent) {
      setChecking(true);
      setError('');
    }
    try {
      const res = await fetchClientSelfServicePixStatus(apiBaseUrl, {
        macAddress: deviceIdentity.macAddress,
        deviceKey: deviceIdentity.deviceKey,
        mpPaymentId: payment.mpPaymentId,
        ownerId: ownerId || undefined,
      });
      if (res.status === 'approved') {
        setStatus('approved');
        setApprovedUntil(res.newExpiresAt);
        onPaymentApproved(res.newExpiresAt, Boolean(res.isNewDevice || isFirstAccess));
      } else if (res.status === 'cancelled' || res.status === 'expired' || res.status === 'rejected') {
        setStatus(res.status);
      }
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Falha ao verificar o pagamento.');
      }
    } finally {
      if (!silent) setChecking(false);
    }
  };

  // Live countdown ticker while QR code is pending
  useEffect(() => {
    if (!payment || status !== 'pending') return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [payment, status]);

  // Automatic status polling every 6 seconds directly via server -> Mercado Pago API
  useEffect(() => {
    if (!payment || status !== 'pending') return;
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkStatus(true);
      }
    }, 6000);
    return () => window.clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payment, status]);

  const handleCopyCode = async () => {
    if (!payment?.qrCode) return;
    try {
      await navigator.clipboard.writeText(payment.qrCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors on restricted WebViews
    }
  };

  const qrImageUrl = payment ? buildPixQrDataUrl(payment.qrCodeBase64) : '';

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="client-pix-title"
    >
      <div className="w-full max-w-2xl bg-[#0B101B] border border-cyan-500/30 rounded-2xl overflow-hidden max-h-[92dvh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <QrCode className="w-5 h-5 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 id="client-pix-title" className="font-display text-base font-bold text-white truncate">
                {isFirstAccess ? 'Ativar acesso com PIX' : 'Renovar com PIX'}
              </h2>
              <p className="text-[11px] font-mono text-slate-400 tabular-nums truncate">
                {deviceIdentity.macAddress} · {deviceIdentity.deviceKey}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto">
          {!payment ? (
            <div className="space-y-4">
              {isFirstAccess && (
                <p className="text-xs text-cyan-200/90 leading-relaxed">
                  Após pagar o PIX, este MAC e Chave são cadastrados e liberados automaticamente
                  no sistema.
                </p>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-300">Escolha o período</p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {MONTH_OPTIONS.map((m) => {
                    const active = months === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMonths(m)}
                        className={`p-3 rounded-xl border text-center cursor-pointer transition-colors ${
                          active
                            ? 'bg-emerald-500/15 border-emerald-400 text-white'
                            : 'bg-[#070A12] border-white/10 text-slate-300 hover:border-white/30'
                        }`}
                      >
                        <p className="text-xs font-semibold">{m === 1 ? '1 mês' : `${m} meses`}</p>
                        <p className="font-mono text-xs text-emerald-300 tabular-nums mt-1">
                          {formatCurrencyBrl(basePriceCents * m)}
                        </p>
                        <p className="text-[10px] text-slate-500 tabular-nums">
                          +{baseDays * m} dias
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="client-pix-name"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Seu nome (opcional)
                  </label>
                  <input
                    id="client-pix-name"
                    type="text"
                    maxLength={80}
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Ex.: João Silva"
                    className="w-full bg-[#070A12] border border-white/15 focus:border-cyan-400/60 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="client-pix-email"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Seu e-mail (opcional)
                  </label>
                  <input
                    id="client-pix-email"
                    type="email"
                    value={payerEmail}
                    onChange={(e) => setPayerEmail(e.target.value)}
                    placeholder="seuemail@exemplo.com"
                    className="w-full bg-[#070A12] border border-white/15 focus:border-cyan-400/60 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="client-pix-cpf"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    CPF (opcional)
                  </label>
                  <input
                    id="client-pix-cpf"
                    type="text"
                    inputMode="numeric"
                    maxLength={18}
                    value={payerCpf}
                    onChange={(e) => setPayerCpf(e.target.value)}
                    placeholder="Somente números"
                    className="w-full bg-[#070A12] border border-white/15 focus:border-cyan-400/60 rounded-lg px-3 py-2 text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div
                  className="flex items-start gap-2 text-xs text-rose-300 bg-rose-950/50 border border-rose-500/35 rounded-lg p-3"
                  role="alert"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                <div className="text-center sm:text-left">
                  <p className="text-[11px] text-slate-400">Total a pagar no PIX</p>
                  <p className="font-display text-2xl font-bold text-white tabular-nums">
                    {formatCurrencyBrl(basePriceCents * months)}
                    <span className="text-xs font-normal text-emerald-400 ml-2">
                      +{baseDays * months} dias
                    </span>
                  </p>
                </div>

                <button
                  type="button"
                  disabled={creating}
                  onClick={() => void handleGenerate()}
                  className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
                  style={{ backgroundColor: accent.primary }}
                >
                  <QrCode className="w-4 h-4" />
                  {creating ? 'Gerando QR Code...' : 'Gerar QR Code PIX'}
                </button>
              </div>
            </div>
          ) : status === 'approved' ? (
            <div className="py-6 text-center space-y-4">
              <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
              <div className="space-y-1.5">
                <h3 className="font-display text-xl font-bold text-white">Pagamento confirmado!</h3>
                <p className="text-sm text-emerald-300 max-w-md mx-auto">
                  {isFirstAccess
                    ? `Seu MAC (${deviceIdentity.macAddress}) e Chave (${deviceIdentity.deviceKey}) foram enviados automaticamente para a área de liberados. O acesso será aberto em instantes.`
                    : approvedUntil
                      ? `Seu acesso foi liberado até ${formatIsoPtBr(approvedUntil)}.`
                      : 'Seu acesso foi liberado automaticamente.'}
                </p>
                {approvedUntil && isFirstAccess && (
                  <p className="text-xs font-mono text-slate-300 tabular-nums">
                    Válido até {formatIsoPtBr(approvedUntil)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-6 py-2.5 text-sm font-semibold text-white rounded-xl cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {isFirstAccess ? 'Ok, aguardar abertura' : 'Continuar assistindo'}
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-5">
              <div className="shrink-0 text-center space-y-2">
                {qrImageUrl ? (
                  <div className="bg-white p-3 rounded-xl inline-block">
                    <img
                      src={qrImageUrl}
                      alt="QR Code PIX"
                      className="w-44 h-44 sm:w-48 sm:h-48 object-contain"
                    />
                  </div>
                ) : (
                  <div className="w-44 h-44 bg-[#070A12] border border-white/10 rounded-xl flex items-center justify-center p-4 text-xs text-slate-400">
                    Use o código PIX Copia e Cola ao lado.
                  </div>
                )}
                <p className="text-xs font-mono text-amber-300 inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 animate-pulse" />
                  {status === 'pending'
                    ? `Aguardando pagamento · ${formatCountdown(payment.expiresAtIso, nowMs)}`
                    : 'Cobrança encerrada'}
                </p>
              </div>

              <div className="flex-1 min-w-0 w-full space-y-3">
                <div>
                  <p className="text-xs text-slate-400">{payment.planTitle}</p>
                  <p className="font-display text-2xl font-bold text-white tabular-nums">
                    {formatCurrencyBrl(payment.amountCents)}
                    <span className="text-xs font-normal text-emerald-400 ml-2">
                      +{payment.daysToAdd} dias
                    </span>
                  </p>
                </div>

                {payment.qrCode && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-400">PIX Copia e Cola</p>
                    <div className="bg-[#070A12] border border-white/10 rounded-lg p-2.5 text-[11px] font-mono text-slate-200 break-all max-h-20 overflow-y-auto">
                      {payment.qrCode}
                    </div>
                  </div>
                )}

                {error && (
                  <p className="text-xs text-rose-300" role="alert">
                    {error}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    disabled={!payment.qrCode}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: accent.primary }}
                  >
                    {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {copied ? 'Copiado!' : 'Copiar código'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void checkStatus(false)}
                    disabled={checking}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-cyan-300 bg-[#070A12] border border-cyan-500/35 hover:border-cyan-400 rounded-lg disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                    {checking ? 'Verificando...' : 'Já paguei'}
                  </button>
                </div>

                {status !== 'pending' && (
                  <button
                    type="button"
                    onClick={() => {
                      setPayment(null);
                      setStatus('pending');
                    }}
                    className="w-full min-h-[40px] text-xs font-medium text-slate-300 border border-white/15 hover:border-white/30 rounded-lg cursor-pointer"
                  >
                    Gerar novo QR Code
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
