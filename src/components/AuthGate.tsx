import { useState } from 'react';
import { Check, Copy, LogIn, MonitorPlay, ShieldCheck } from 'lucide-react';
import {
  formatAuthError,
  loginAdminAccount,
  sendAdminPasswordReset,
} from '../lib/firebase';
import type { DeviceIdentity } from '../lib/deviceIdentity';
import { ACCENT_PRESETS } from '../types';
import { BrandLogo } from './BrandLogo';

interface AuthGateProps {
  deviceIdentity: DeviceIdentity;
  onOpenDevicePlayer: () => void;
  adminOnly?: boolean;
}

type AuthMode = 'login' | 'reset';

export function AuthGate({ deviceIdentity, onOpenDevicePlayer, adminOnly = false }: AuthGateProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedField, setCopiedField] = useState<'mac' | 'key' | 'both' | null>(null);

  const accent = ACCENT_PRESETS.amber;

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
      if (mode === 'login') {
        await loginAdminAccount(email, password);
      } else {
        await sendAdminPasswordReset(email);
        setNotice('Link de redefinição de senha enviado para o seu e-mail.');
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (adminOnly) {
    return (
      <div className="relative min-h-[100dvh] bg-[#0B0E14] text-slate-100 flex items-center justify-center p-5 pt-safe pb-safe">
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 20% 18%, rgba(2,132,199,0.16), transparent 48%), radial-gradient(circle at 82% 85%, rgba(217,119,6,0.1), transparent 48%)',
          }}
        />

        <div className="relative z-10 w-full max-w-sm bg-[#121620] border border-[#232A3B] rounded-2xl p-6 space-y-5">
          <div className="flex flex-col items-center text-center gap-2.5">
            <BrandLogo appName="VeloPlayer Admin" accentPrimary="#0284c7" size="lg" />
            <div>
              <h1 className="font-display text-xl font-bold text-white tracking-tight">
                VeloPlayer Admin
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Gerencie dispositivos, DNS, layout e atualizações.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label htmlFor="admin-apk-email" className="block text-xs font-medium text-slate-300 mb-1">
                E-mail do administrador
              </label>
              <input
                id="admin-apk-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@seudominio.com"
                className="w-full min-h-[44px] bg-[#0B0E14] border border-[#232A3B] focus:border-sky-500 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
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
                  className="w-full min-h-[44px] bg-[#0B0E14] border border-[#232A3B] focus:border-sky-500 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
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
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              {submitting
                ? 'Aguarde...'
                : mode === 'reset'
                  ? 'Enviar link de recuperação'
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
    <div className="relative min-h-[100dvh] bg-[#0B0E14] text-slate-100 flex flex-col">
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 20% 20%, rgba(217,119,6,0.12), transparent 45%), radial-gradient(circle at 80% 70%, rgba(56,189,248,0.08), transparent 45%)',
        }}
      />

      <header className="relative z-10 pt-safe px-safe border-b border-white/10">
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
            className="min-h-[40px] inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
              <p className="text-sm font-medium text-amber-400 mb-3">
                Painel Web · Sincronizado com o APK
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.08] [text-wrap:balance]">
                Gerencie marca, dispositivos e DNS em tempo real.
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                Cadastre o MAC e a Chave exibidos no APK para vincular automaticamente a identidade
                visual, servidor DNS, playlist autorizada, status e data de validade.
              </p>
            </div>

            <div className="bg-[#121620] border border-[#232A3B] rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-[#0B0E14] border border-[#232A3B] rounded-lg p-3.5">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-slate-400">MAC deste navegador</span>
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

                <div className="bg-[#0B0E14] border border-[#232A3B] rounded-lg p-3.5">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-slate-400">Chave (Device Key)</span>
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
                  <p className="font-mono text-base font-semibold text-amber-400 tabular-nums tracking-wide">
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
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors cursor-pointer"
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
            <div className="bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 md:p-7 space-y-5 w-full max-w-md mx-auto lg:mr-0 lg:ml-auto">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Painel Administrativo
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  Acesso exclusivo para administradores cadastrados.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div>
                  <label htmlFor="admin-email" className="block text-xs font-medium text-slate-300 mb-1">
                    Usuário (e-mail)
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@seudominio.com"
                    className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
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
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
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
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {submitting
                    ? 'Aguarde...'
                    : mode === 'reset'
                      ? 'Enviar link de recuperação'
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

              <div className="flex items-start gap-2 pt-3 text-xs text-slate-400 border-t border-[#232A3B]">
                <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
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
