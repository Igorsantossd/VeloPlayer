import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Baby,
  Check,
  ExternalLink,
  Film,
  Lock,
  MonitorOff,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  Trash2,
  Tv,
  Users,
  X,
} from 'lucide-react';
import type {
  ConcurrentSessionRecord,
  MediaSection,
  PlaylistItem,
  ViewerProfileRecord,
} from '../types';

const AVATAR_COLORS: Record<string, string> = {
  sky: 'bg-sky-600',
  emerald: 'bg-emerald-600',
  amber: 'bg-amber-600',
  rose: 'bg-rose-600',
  violet: 'bg-violet-600',
  teal: 'bg-teal-600',
};

export function SupportQrModal({
  appName,
  supportQrUrl,
  supportContact,
  officialSiteUrl,
  termsUrl,
  privacyUrl,
  accentPrimary,
  onClose,
}: {
  appName: string;
  supportQrUrl?: string;
  supportContact?: string;
  officialSiteUrl?: string;
  termsUrl?: string;
  privacyUrl?: string;
  accentPrimary: string;
  onClose: () => void;
}) {
  const [svgMarkup, setSvgMarkup] = useState('');
  const qrTarget = useMemo(() => {
    const clean = (supportQrUrl || '').trim();
    if (clean && /^https?:\/\//i.test(clean)) return clean;
    const contact = (supportContact || '').trim();
    if (contact && /^https?:\/\//i.test(contact)) return contact;
    const digits = contact.replace(/\D/g, '');
    if (digits.length >= 10) return `https://wa.me/${digits}`;
    return (officialSiteUrl || '').trim();
  }, [supportQrUrl, supportContact, officialSiteUrl]);

  useEffect(() => {
    let active = true;
    if (!qrTarget) {
      setSvgMarkup('');
      return;
    }
    void QRCode.toString(qrTarget, {
      type: 'svg',
      margin: 1,
      width: 220,
      color: { dark: '#0B1220', light: '#FFFFFF' },
    })
      .then((svg) => {
        if (active) setSvgMarkup(svg);
      })
      .catch(() => {
        if (active) setSvgMarkup('');
      });
    return () => {
      active = false;
    };
  }, [qrTarget]);

  const legalLinks = [
    { label: 'Site oficial', url: (officialSiteUrl || '').trim() },
    { label: 'Termos de uso', url: (termsUrl || '').trim() },
    { label: 'Privacidade (LGPD)', url: (privacyUrl || '').trim() },
  ].filter((l) => /^https?:\/\//i.test(l.url));

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Suporte e informações legais"
    >
      <div className="w-full max-w-md bg-[#0B1220] border border-white/15 rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5" style={{ color: accentPrimary }} />
            <h2 className="font-display text-lg font-bold text-white">
              Suporte & Informações
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col items-center text-center gap-3 py-2">
          {svgMarkup ? (
            <div
              className="w-48 h-48 rounded-xl bg-white p-2 shadow-lg [&_svg]:w-full [&_svg]:h-full"
              // Safe: generated locally by qrcode library as static SVG markup from validated http(s) URL
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <div className="w-44 h-44 rounded-xl bg-[#050912] border border-white/10 flex flex-col items-center justify-center p-4 text-center">
              <QrCode className="w-10 h-10 text-slate-600 mb-2" />
              <p className="text-xs text-slate-400">
                QR Code de suporte ainda não configurado no painel.
              </p>
            </div>
          )}

          <p className="text-xs text-slate-300 leading-relaxed">
            Aponte a câmera do celular para falar com o suporte oficial do{' '}
            <span className="font-semibold text-white">{appName}</span>.
          </p>

          {supportContact && (
            <p className="text-xs font-mono text-sky-300 break-all">{supportContact}</p>
          )}
        </div>

        {legalLinks.length > 0 && (
          <div className="border-t border-white/10 pt-3 space-y-2">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">
              Links oficiais
            </p>
            <div className="space-y-1.5">
              {legalLinks.map((link) => (
                <a
                  key={link.label}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#050912] border border-white/10 hover:border-sky-400/40 text-xs text-slate-200 transition-colors"
                >
                  <span className="truncate">{link.label}</span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </a>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[42px] rounded-xl text-xs font-semibold text-white cursor-pointer"
          style={{ backgroundColor: accentPrimary }}
        >
          Fechar
        </button>
      </div>
    </div>
  );
}

export function ParentalPinModal({
  mode,
  title,
  subtitle,
  accentPrimary,
  onSubmit,
  onRemove,
  onClose,
}: {
  mode: 'verify' | 'setup';
  title: string;
  subtitle: string;
  accentPrimary: string;
  onSubmit: (pin: string) => Promise<string | null>;
  onRemove?: () => Promise<void>;
  onClose: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const appendDigit = (digit: string) => {
    setError('');
    setPin((prev) => (prev.length >= 4 ? prev : prev + digit));
  };

  const handleConfirm = async () => {
    if (pin.length !== 4) {
      setError('Digite os 4 dígitos do PIN.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const errMsg = await onSubmit(pin);
      if (errMsg) {
        setError(errMsg);
        setPin('');
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        setPin((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && pin.length === 4) {
        void handleConfirm();
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-xs bg-[#0B1220] border border-white/15 rounded-2xl p-6 space-y-5">
        <div className="text-center space-y-1.5">
          <div className="mx-auto w-11 h-11 rounded-xl bg-white/[0.06] flex items-center justify-center">
            {mode === 'verify' ? (
              <Lock className="w-5 h-5" style={{ color: accentPrimary }} />
            ) : (
              <ShieldCheck className="w-5 h-5" style={{ color: accentPrimary }} />
            )}
          </div>
          <h2 className="font-display text-lg font-bold text-white">{title}</h2>
          <p className="text-xs text-slate-400">{subtitle}</p>
        </div>

        <div className="flex items-center justify-center gap-3">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`w-10 h-11 rounded-lg border flex items-center justify-center font-mono text-xl font-bold ${
                pin[idx]
                  ? 'border-sky-400/60 bg-sky-500/10 text-white'
                  : 'border-white/15 bg-[#050912] text-slate-600'
              }`}
            >
              {pin[idx] ? '•' : ''}
            </div>
          ))}
        </div>

        {error && (
          <p className="text-xs text-rose-400 text-center" role="alert">
            {error}
          </p>
        )}

        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => appendDigit(d)}
              className="min-h-[46px] rounded-xl bg-[#050912] border border-white/10 hover:border-sky-400/40 text-base font-mono font-semibold text-white cursor-pointer"
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPin('')}
            className="min-h-[46px] rounded-xl bg-[#050912] border border-white/10 text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
          >
            Limpar
          </button>
          <button
            type="button"
            onClick={() => appendDigit('0')}
            className="min-h-[46px] rounded-xl bg-[#050912] border border-white/10 hover:border-sky-400/40 text-base font-mono font-semibold text-white cursor-pointer"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => setPin((prev) => prev.slice(0, -1))}
            className="min-h-[46px] rounded-xl bg-[#050912] border border-white/10 text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
          >
            ⌫
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={busy || pin.length !== 4}
            onClick={() => void handleConfirm()}
            className="w-full min-h-[42px] rounded-xl text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: accentPrimary }}
          >
            {busy ? 'Validando...' : mode === 'verify' ? 'Desbloquear' : 'Salvar PIN'}
          </button>
          {mode === 'setup' && onRemove && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRemove()}
              className="w-full min-h-[38px] rounded-xl text-xs font-medium text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 cursor-pointer"
            >
              Desativar PIN parental
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[38px] rounded-xl text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

export function ProfilesModal({
  profiles,
  activeProfileId,
  hasPin,
  accentPrimary,
  onSelectProfile,
  onCreateProfile,
  onDeleteProfile,
  onOpenPinSetup,
  onClose,
}: {
  profiles: ViewerProfileRecord[];
  activeProfileId: string;
  hasPin: boolean;
  accentPrimary: string;
  onSelectProfile: (profile: ViewerProfileRecord | null) => void;
  onCreateProfile: (draft: {
    name: string;
    avatarColor: string;
    isKids: boolean;
    pinProtected: boolean;
  }) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onOpenPinSetup: () => void;
  onClose: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('sky');
  const [isKids, setIsKids] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErr('Informe um nome para o perfil.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await onCreateProfile({
        name: name.trim(),
        avatarColor: color,
        isKids,
        pinProtected: false,
      });
      setName('');
      setIsKids(false);
      setCreating(false);
    } catch {
      setErr('Não foi possível criar o perfil agora.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg bg-[#0B1220] border border-white/15 rounded-2xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5" style={{ color: accentPrimary }} />
            <h2 className="font-display text-lg font-bold text-white">Quem está assistindo?</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!creating ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => {
                  onSelectProfile(null);
                  onClose();
                }}
                className={`rounded-xl border p-4 flex flex-col items-center gap-2 cursor-pointer transition-colors ${
                  !activeProfileId
                    ? 'bg-sky-500/10 border-sky-400/50'
                    : 'bg-[#050912] border-white/10 hover:border-white/25'
                }`}
              >
                <div className="w-12 h-12 rounded-full bg-slate-700 flex items-center justify-center text-white font-display font-bold text-lg">
                  P
                </div>
                <span className="text-xs font-semibold text-white truncate max-w-full">
                  Principal
                </span>
                {!activeProfileId && <Check className="w-3.5 h-3.5 text-sky-400" />}
              </button>

              {profiles.map((p) => {
                const active = p.id === activeProfileId;
                return (
                  <div
                    key={p.id}
                    className={`relative rounded-xl border p-4 flex flex-col items-center gap-2 transition-colors ${
                      active
                        ? 'bg-sky-500/10 border-sky-400/50'
                        : 'bg-[#050912] border-white/10 hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProfile(p);
                        onClose();
                      }}
                      className="flex flex-col items-center gap-2 w-full cursor-pointer"
                    >
                      <div
                        className={`w-12 h-12 rounded-full flex items-center justify-center text-white font-display font-bold text-lg ${AVATAR_COLORS[p.avatarColor] || 'bg-sky-600'}`}
                      >
                        {p.isKids ? (
                          <Baby className="w-6 h-6" />
                        ) : (
                          p.name.slice(0, 1).toUpperCase()
                        )}
                      </div>
                      <span className="text-xs font-semibold text-white truncate max-w-full">
                        {p.name}
                      </span>
                      {p.isKids && (
                        <span className="text-[10px] font-medium text-emerald-300">Kids</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteProfile(p.id)}
                      aria-label={`Excluir perfil ${p.name}`}
                      className="absolute top-1.5 right-1.5 p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}

              {profiles.length < 5 && (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="rounded-xl border border-dashed border-white/20 hover:border-sky-400/50 p-4 flex flex-col items-center justify-center gap-2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <Plus className="w-6 h-6" />
                  <span className="text-xs font-medium">Novo perfil</span>
                </button>
              )}
            </div>

            <div className="border-t border-white/10 pt-3 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-400 flex items-center gap-2">
                <Lock className="w-4 h-4 text-slate-500" />
                <span>
                  Controle parental:{' '}
                  <strong className="text-white">{hasPin ? 'PIN ativo' : 'Desativado'}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenPinSetup}
                className="px-3.5 py-2 text-xs font-semibold text-white rounded-lg border border-white/15 hover:border-sky-400/50 cursor-pointer"
              >
                {hasPin ? 'Alterar PIN' : 'Definir PIN'}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300" htmlFor="prof-name">
                Nome do perfil
              </label>
              <input
                id="prof-name"
                type="text"
                maxLength={32}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Sala, Crianças, Quarto"
                className="w-full rounded-lg bg-[#050912] border border-white/15 px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-400/50"
              />
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-300">Cor do avatar</p>
              <div className="flex items-center gap-2">
                {Object.entries(AVATAR_COLORS).map(([key, cls]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setColor(key)}
                    aria-label={key}
                    className={`w-8 h-8 rounded-full ${cls} cursor-pointer ${
                      color === key ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0B1220]' : ''
                    }`}
                  />
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={isKids}
                onChange={(e) => setIsKids(e.target.checked)}
                className="rounded border-white/20 bg-[#050912]"
              />
              Perfil Kids (oculta canais e títulos adultos +18 automaticamente)
            </label>

            {err && <p className="text-xs text-rose-400">{err}</p>}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-4 py-2 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Voltar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accentPrimary }}
              >
                {busy ? 'Criando...' : 'Criar perfil'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function GlobalSearchModal({
  items,
  getSection,
  accentPrimary,
  onSelectItem,
  onClose,
}: {
  items: PlaylistItem[];
  getSection: (item: PlaylistItem) => MediaSection;
  accentPrimary: string;
  onSelectItem: (item: PlaylistItem) => void;
  onClose: () => void;
}) {
  const [term, setTerm] = useState('');

  const matches = useMemo(() => {
    const q = term.trim().toLowerCase();
    if (!q) return items.slice(0, 24);
    const out: PlaylistItem[] = [];
    for (const item of items) {
      if (
        item.name.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
      ) {
        out.push(item);
        if (out.length >= 60) break;
      }
    }
    return out;
  }, [items, term]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sectionLabel = (s: MediaSection) =>
    s === 'live' ? 'Ao vivo' : s === 'movies' ? 'Filme' : 'Série';

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-sm flex items-start justify-center p-4 pt-12"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl bg-[#0B1220] border border-white/15 rounded-2xl overflow-hidden flex flex-col max-h-[82vh]">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10">
          <Search className="w-4 h-4 shrink-0" style={{ color: accentPrimary }} />
          <input
            type="text"
            autoFocus
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Buscar canal, filme ou série em todo o catálogo..."
            className="flex-1 bg-transparent text-sm text-white focus:outline-none placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca"
            className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
          {matches.length === 0 ? (
            <p className="text-sm text-slate-500 py-10 text-center">
              Nenhum resultado para “{term}”.
            </p>
          ) : (
            matches.map((item) => {
              const sec = getSection(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectItem(item);
                    onClose();
                  }}
                  className="w-full px-4 py-3 flex items-center gap-3 hover:bg-white/[0.05] text-left cursor-pointer transition-colors"
                >
                  <div className="w-10 h-10 rounded-lg bg-[#050912] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                    {item.logo ? (
                      <img
                        src={item.logo}
                        alt=""
                        className="w-full h-full object-contain"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    ) : sec === 'live' ? (
                      <Tv className="w-4 h-4 text-slate-500" />
                    ) : (
                      <Film className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{item.name}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {sectionLabel(sec)}
                      {item.group ? ` · ${item.group}` : ''}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function ConcurrentLimitModal({
  maxScreens,
  sessions,
  currentSessionId,
  accentPrimary,
  onDisconnectSession,
  onRetry,
}: {
  maxScreens: number;
  sessions: ConcurrentSessionRecord[];
  currentSessionId: string;
  accentPrimary: string;
  onDisconnectSession: (sessionId: string) => Promise<void>;
  onRetry: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[90] bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md bg-[#0B1220] border border-amber-400/35 rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 flex items-center justify-center text-amber-300 shrink-0">
            <MonitorOff className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              Limite de telas atingido
            </h2>
            <p className="text-xs text-slate-400">
              Seu plano permite até {maxScreens} tela(s) simultânea(s).
            </p>
          </div>
        </div>

        <div className="space-y-2 max-h-52 overflow-y-auto">
          {sessions
            .filter((s) => s.sessionId !== currentSessionId)
            .map((s) => (
              <div
                key={s.sessionId}
                className="flex items-center justify-between gap-3 rounded-lg bg-[#050912] border border-white/10 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{s.deviceModel}</p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {s.platform === 'android' ? 'Android / TV Box' : 'Web'}
                    {s.activeChannel ? ` · ${s.activeChannel}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void onDisconnectSession(s.sessionId)}
                  className="px-3 py-1.5 text-[11px] font-semibold text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 rounded-lg cursor-pointer shrink-0"
                >
                  Desconectar
                </button>
              </div>
            ))}
        </div>

        <button
          type="button"
          onClick={onRetry}
          className="w-full min-h-[42px] rounded-xl text-xs font-semibold text-white cursor-pointer"
          style={{ backgroundColor: accentPrimary }}
        >
          Tentar acessar novamente
        </button>
      </div>
    </div>
  );
}
