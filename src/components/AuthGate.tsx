import { useState } from 'react';
import { Briefcase, Building2, Check, Copy, LogIn, MonitorPlay, ShieldCheck, UserCheck } from 'lucide-react';
import {
  formatAuthError,
  loginAdminAccount,
  resolveResellerAuthEmail,
  sendAdminPasswordReset,
} from '../lib/firebase';
import type { DeviceIdentity } from '../lib/deviceIdentity';
import { ACCENT_PRESETS } from '../types';
import { BrandLogo } from './BrandLogo';
import futuristicBackdropAsset from '../assets/images/futuristic_player_backdrop_1798118430180.jpg';

interface AuthGateProps {
  deviceIdentity: DeviceIdentity;
  onOpenDevicePlayer: () => void;
  adminOnly?: boolean;
}

type AuthMode = 'login' | 'reset';
type AccessRoleTab = 'admin' | 'branch' | 'reseller';

export function AuthGate({ deviceIdentity, onOpenDevicePlayer, adminOnly = false }: AuthGateProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [roleTab, setRoleTab] = useState<AccessRoleTab>('admin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [copiedField, setCopiedField] = useState<'mac' | 'key' | 'both' | null>(null);

  const accent = ACCENT_PRESETS.sky;

  const copyText = async (value: string, field: 'mac' | 'key' | 'both') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2000);
    } catch {
      // Ignore
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (mode !== 'reset' && password.length < 6) {
      setError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      const authEmail =
        roleTab === 'reseller' ? resolveResellerAuthEmail(email) : email.trim();
      if (!authEmail) {
        setError(
          roleTab === 'reseller'
            ? 'Informe um usuário ou e-mail válido.'
            : 'Informe um endereço de e-mail válido.',
        );
        return;
      }
      if (mode === 'login') {
        await loginAdminAccount(authEmail, password);
      } else {
        if (!email.includes('@')) {
          setError(
            'Contas com usuário curto devem ter a senha redefinida pelo administrador.',
          );
          return;
        }
        await sendAdminPasswordReset(authEmail);
        setNotice('Link de redefinição de senha enviado para o seu e-mail.');
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const roleToggle = (
    <div
      className="grid grid-cols-3 gap-1 p-1 bg-[#040914]/90 border border-sky-400/15 rounded-xl"
      role="tablist"
      aria-label="Tipo de acesso"
    >
      <button
        type="button"
        role="tab"
        aria-selected={roleTab === 'admin'}
        onClick={() => {
          setRoleTab('admin');
          setError('');
        }}
        className={`min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg text-[11px] sm:text-xs font-semibold vp-smooth cursor-pointer px-1.5 ${
          roleTab === 'admin'
            ? 'bg-sky-500/20 text-white border border-sky-400/40'
            : 'text-slate-400 hover:text-slate-200 border border-transparent'
        }`}
      >
        <UserCheck className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">Admin</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={roleTab === 'branch'}
        onClick={() => {
          setRoleTab('branch');
          setError('');
        }}
        className={`min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg text-[11px] sm:text-xs font-semibold vp-smooth cursor-pointer px-1.5 ${
          roleTab === 'branch'
            ? 'bg-sky-500/20 text-white border border-sky-400/40'
            : 'text-slate-400 hover:text-slate-200 border border-transparent'
        }`}
      >
        <Building2 className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">Filial</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={roleTab === 'reseller'}
        onClick={() => {
          setRoleTab('reseller');
          setError('');
        }}
        className={`min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg text-[11px] sm:text-xs font-semibold vp-smooth cursor-pointer px-1.5 ${
          roleTab === 'reseller'
            ? 'bg-sky-500/20 text-white border border-sky-400/40'
            : 'text-slate-400 hover:text-slate-200 border border-transparent'
        }`}
      >
        <Briefcase className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">Revenda</span>
      </button>
    </div>
  );

  const backgroundLayers = (
    <>
      {!backdropFailed && (
        <img
          src={futuristicBackdropAsset}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setBackdropFailed(true)}
          className="fixed inset-0 w-full h-full object-cover object-center opacity-35 pointer-events-none select-none"
        />
      )}
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none vp-canvas-grid opacity-80"
      />
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(180deg, rgba(3,6,12,0.72) 0%, rgba(3,6,12,0.68) 45%, rgba(3,6,12,0.92) 100%), radial-gradient(circle at 18% 18%, rgba(14,165,233,0.18), transparent 48%), radial-gradient(circle at 82% 84%, rgba(56,189,248,0.1), transparent 52%)',
        }}
      />
    </>
  );

  if (adminOnly) {
    return (
      <div className="relative min-h-[100dvh] bg-[#03060C] text-slate-100 flex items-center justify-center p-5 pt-safe pb-safe overflow-hidden">
        {backgroundLayers}

        <div className="relative z-10 w-full max-w-sm vp-glass-elevated vp-corner-frame rounded-2xl p-6 space-y-5">
          <div className="flex flex-col items-center text-center gap-2.5">
            <BrandLogo appName="VeloPlayer Admin" accentPrimary={accent.primary} size="lg" />
            <div>
              <h1 className="font-display text-xl font-bold text-white tracking-tight">
                {roleTab === 'branch'
                  ? 'Portal da Filial'
                  : roleTab === 'reseller'
                    ? 'Portal do Revendedor'
                    : 'VeloPlayer Admin'}
              </h1>
              <p className="text-xs text-slate-300/90 mt-1">
                {roleTab === 'branch'
                  ? 'Acesse os dispositivos exclusivos da sua unidade.'
                  : roleTab === 'reseller'
                    ? 'Gerencie seus MACs e créditos de revenda.'
                    : 'Gerencie dispositivos, filiais, revenda e atualizações.'}
              </p>
            </div>
          </div>

          {roleToggle}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label htmlFor="admin-apk-email" className="block text-xs font-medium text-slate-300 mb-1">
                {roleTab === 'branch'
                  ? 'E-mail da filial'
                  : roleTab === 'reseller'
                    ? 'Usuário ou e-mail'
                    : 'E-mail do administrador'}
              </label>
              <input
                id="admin-apk-email"
                type={roleTab === 'reseller' ? 'text' : 'email'}
                required
                autoComplete={roleTab === 'reseller' ? 'username' : 'email'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={
                  roleTab === 'branch'
                    ? 'filial@seudominio.com'
                    : roleTab === 'reseller'
                      ? 'ex.: revenda.centro'
                      : 'admin@seudominio.com'
                }
                className="w-full min-h-[44px] bg-[#040914]/95 border border-sky-400/20 focus:border-sky-400/60 rounded-xl px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none vp-smooth"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label
                  htmlFor="admin-apk-password"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Senha
                </label>
                <input
                  id="admin-apk-password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Digite sua senha"
                  className="w-full min-h-[44px] bg-[#040914]/95 border border-sky-400/20 focus:border-sky-400/60 rounded-xl px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none vp-smooth"
                />
              </div>
            )}

            {error && (
              <p className="text-xs text-rose-400 leading-relaxed" role="alert">
                {error}
              </p>
            )}

            {notice && (
              <p className="text-xs text-emerald-400 leading-relaxed" role="status">
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-500 disabled:opacity-60 rounded-xl vp-smooth cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              {submitting
                ? 'Aguarde...'
                : mode === 'reset'
                  ? 'Enviar link de recuperação'
                  : roleTab === 'branch'
                    ? 'Entrar na filial'
                    : roleTab === 'reseller'
                      ? 'Entrar na revenda'
                      : 'Entrar no painel'}
            </button>

            {mode === 'login' ? (
              <button
                type="button"
                onClick={() => {
                  setMode('reset');
                  setError('');
                  setNotice('');
                }}
                className="w-full min-h-[38px] text-center text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Esqueci minha senha
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className="w-full min-h-[38px] text-center text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Voltar para entrar
              </button>
            )}
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-[100dvh] bg-[#03060C] text-slate-100 flex flex-col overflow-hidden">
      {backgroundLayers}

      <header className="relative z-10 pt-safe px-safe border-b border-sky-400/15 bg-[#03060C]/65 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 md:px-10 py-3.5">
          <div className="flex items-center gap-2.5 whitespace-nowrap min-w-0">
            <BrandLogo appName="VeloPlayer" accentPrimary={accent.primary} size="sm" />
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
              VeloPlayer
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenDevicePlayer}
            className="min-h-[40px] inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-xl vp-smooth whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MonitorPlay className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Prévia do Player</span>
            <span className="sm:hidden">Player</span>
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center px-4 sm:px-6 md:px-10 py-6 sm:py-10 pb-safe px-safe">
        <div className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-300/90 mb-3">
                Central de comando · Sincronização instantânea
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.06] [text-wrap:balance]">
                Controle total de dispositivos, filiais e rede.
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-300/90 leading-relaxed max-w-xl">
                Cada matriz e cada filial opera com seu próprio login seguro, cotas, DNS, segurança
                por IP/região e liberação imediata nos APKs.
              </p>
            </div>

            <div className="vp-glass-panel vp-corner-frame rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="bg-[#040914]/90 border border-sky-400/20 rounded-xl p-3.5">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-sky-300/80">MAC deste navegador</span>
                    <button
                      type="button"
                      onClick={() => void copyText(deviceIdentity.macAddress, 'mac')}
                      aria-label="Copiar MAC"
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      {copiedField === 'mac' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="font-mono text-base font-semibold text-white tabular-nums tracking-wide">
                    {deviceIdentity.macAddress}
                  </p>
                </div>

                <div className="bg-[#040914]/90 border border-sky-400/20 rounded-xl p-3.5">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-sky-300/80">Chave (Device Key)</span>
                    <button
                      type="button"
                      onClick={() => void copyText(deviceIdentity.deviceKey, 'key')}
                      aria-label="Copiar chave"
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      {copiedField === 'key' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="font-mono text-base font-semibold text-sky-300 tabular-nums tracking-wide">
                    {deviceIdentity.deviceKey}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  void copyText(
                    `MAC: ${deviceIdentity.macAddress}\nChave: ${deviceIdentity.deviceKey}`,
                    'both',
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 border border-sky-400/25 hover:border-sky-400/55 rounded-xl vp-smooth cursor-pointer"
              >
                {copiedField === 'both' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedField === 'both' ? 'Copiado!' : 'Copiar MAC e chave'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="vp-glass-elevated vp-corner-frame rounded-2xl p-5 sm:p-6 md:p-7 space-y-5 w-full max-w-md mx-auto lg:mr-0 lg:ml-auto">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  {roleTab === 'branch'
                    ? 'Portal da Filial'
                    : roleTab === 'reseller'
                      ? 'Portal do Revendedor'
                      : 'Painel Administrativo'}
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  {roleTab === 'branch'
                    ? 'Entre com o e-mail e a senha cadastrados pelo administrador.'
                    : roleTab === 'reseller'
                      ? 'Entre com seu usuário e senha de revendedor.'
                      : 'Acesso exclusivo para administradores cadastrados.'}
                </p>
              </div>

              {roleToggle}

              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div>
                  <label htmlFor="admin-email" className="block text-xs font-medium text-slate-300 mb-1">
                    {roleTab === 'branch'
                      ? 'E-mail da filial'
                      : roleTab === 'reseller'
                        ? 'Usuário ou e-mail'
                        : 'Usuário (e-mail)'}
                  </label>
                  <input
                    id="admin-email"
                    type={roleTab === 'reseller' ? 'text' : 'email'}
                    required
                    autoComplete={roleTab === 'reseller' ? 'username' : 'email'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      roleTab === 'branch'
                        ? 'filial@seudominio.com'
                        : roleTab === 'reseller'
                          ? 'ex.: revenda.centro'
                          : 'admin@seudominio.com'
                    }
                    className="w-full min-h-[44px] bg-[#040914]/95 border border-sky-400/20 focus:border-sky-400/60 rounded-xl px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none vp-smooth"
                  />
                </div>

                {mode !== 'reset' && (
                  <div>
                    <label
                      htmlFor="admin-password"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Senha
                    </label>
                    <input
                      id="admin-password"
                      type="password"
                      required
                      minLength={6}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Digite sua senha"
                      className="w-full min-h-[44px] bg-[#040914]/95 border border-sky-400/20 focus:border-sky-400/60 rounded-xl px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none vp-smooth"
                    />
                  </div>
                )}

                {error && (
                  <p className="text-xs text-rose-400 leading-relaxed" role="alert">
                    {error}
                  </p>
                )}

                {notice && (
                  <p className="text-xs text-emerald-400 leading-relaxed" role="status">
                    {notice}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-500 disabled:opacity-60 rounded-xl vp-smooth cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {submitting
                    ? 'Aguarde...'
                    : mode === 'reset'
                      ? 'Enviar link de recuperação'
                      : roleTab === 'branch'
                        ? 'Entrar na filial'
                        : roleTab === 'reseller'
                          ? 'Entrar na revenda'
                          : 'Entrar no painel'}
                </button>

                {mode === 'login' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setError('');
                      setNotice('');
                    }}
                    className="w-full text-center text-xs text-slate-400 hover:text-slate-200 cursor-pointer pt-1"
                  >
                    Esqueci minha senha
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError('');
                      setNotice('');
                    }}
                    className="w-full text-center text-xs text-slate-400 hover:text-slate-200 cursor-pointer pt-1"
                  >
                    Voltar para entrar
                  </button>
                )}
              </form>

              <div className="flex items-start gap-2 pt-3 text-xs text-slate-400 border-t border-sky-400/15">
                <ShieldCheck className="w-4 h-4 text-sky-400/80 shrink-0 mt-0.5" />
                <span>
                  Este aplicativo não inclui nem fornece canais, filmes ou séries. Reproduz apenas
                  mídias inseridas pelo usuário.
                </span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
