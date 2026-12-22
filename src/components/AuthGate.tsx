import { useState } from 'react';
import { Check, Copy, LogIn, MonitorPlay, ShieldCheck, UserPlus } from 'lucide-react';
import {
  formatAuthError,
  loginAdminAccount,
  registerAdminAccount,
  sendAdminPasswordReset,
} from '../lib/firebase';
import type { DeviceIdentity } from '../lib/deviceIdentity';
import { ACCENT_PRESETS, DEFAULT_BACKDROP_PATH } from '../types';
import { BrandLogo } from './BrandLogo';

interface AuthGateProps {
  deviceIdentity: DeviceIdentity;
  onOpenDevicePlayer: () => void;
}

type AuthMode = 'login' | 'register' | 'reset';

export function AuthGate({ deviceIdentity, onOpenDevicePlayer }: AuthGateProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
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
      // Clipboard API may be unavailable on insecure contexts
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (mode === 'register' && password !== confirmPassword) {
      setError('As senhas digitadas não coincidem.');
      return;
    }

    if (mode !== 'reset' && password.length < 6) {
      setError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await loginAdminAccount(email, password);
      } else if (mode === 'register') {
        await registerAdminAccount(email, password, displayName);
        setNotice('Conta criada! Enviamos um link de confirmação para o seu e-mail.');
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

  return (
    <div className="relative min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <img
          src={DEFAULT_BACKDROP_PATH}
          alt="Ambiente de exibição em sala escura minimalista"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0E14] via-[#0B0E14]/78 to-[#0B0E14]/55" />
      </div>

      <header className="relative z-10 flex items-center justify-between gap-6 px-5 md:px-10 py-4 border-b border-white/10">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandLogo appName="VeloPlayer" accentPrimary={accent.primary} size="sm" />
          <span className="font-display text-lg font-bold tracking-tight text-white">VeloPlayer</span>
        </div>

        <button
          type="button"
          onClick={onOpenDevicePlayer}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <MonitorPlay className="w-3.5 h-3.5" />
          Abrir Player
        </button>
      </header>

      <main className="relative z-10 flex-1 flex items-center px-5 md:px-10 py-10">
        <div className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left: Automatic Device MAC + Player Launch */}
          <div className="lg:col-span-6 space-y-6">
            <div>
              <p className="text-sm font-medium text-amber-400 mb-3">
                Identificação automática do dispositivo
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.08] [text-wrap:balance]">
                Pronto para reproduzir suas listas M3U e HLS.
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                Seu identificador no formato MAC e a chave do aparelho são gerados automaticamente
                e permanecem fixos nesta instalação.
              </p>
            </div>

            <div className="bg-[#121620]/90 backdrop-blur-md border border-[#232A3B] rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-[#0B0E14] border border-[#232A3B] rounded-lg p-3.5">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-slate-400">MAC do dispositivo</span>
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

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenDevicePlayer}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <MonitorPlay className="w-4 h-4" />
                  Abrir Player agora
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      `MAC: ${deviceIdentity.macAddress}\nChave: ${deviceIdentity.deviceKey}`,
                      'both',
                    )
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-200 border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedField === 'both' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedField === 'both' ? 'Copiado!' : 'Copiar MAC e chave'}
                </button>
              </div>

              <p className="text-xs text-slate-500 leading-relaxed">
                Por privacidade, Android 10+ e navegadores bloqueiam a leitura do MAC físico da
                placa Wi-Fi; este código persistente identifica o aparelho de forma única e fixa.
              </p>
            </div>
          </div>

          {/* Right: Admin Custom Email/Password Auth */}
          <div className="lg:col-span-6">
            <div className="bg-[#121620]/95 backdrop-blur-md border border-[#232A3B] rounded-xl p-6 md:p-7 space-y-5 max-w-md lg:ml-auto">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Painel Administrativo
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  Entre ou cadastre seu próprio e-mail e senha de administrador.
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-[#232A3B] rounded-lg">
                {(
                  [
                    ['login', 'Entrar'],
                    ['register', 'Criar conta'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setMode(key);
                      setError('');
                      setNotice('');
                    }}
                    className={`flex-1 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      mode === key || (mode === 'reset' && key === 'login')
                        ? 'bg-[#1F2637] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="admin-name"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Nome do administrador
                    </label>
                    <input
                      id="admin-name"
                      type="text"
                      maxLength={60}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ex.: Igor"
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="admin-email"
                    className="block text-xs font-medium text-slate-300 mb-1"
                  >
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
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
                    />
                  </div>
                )}

                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="admin-confirm"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Confirmar senha
                    </label>
                    <input
                      id="admin-confirm"
                      type="password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repita a senha"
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
                  {mode === 'register' ? (
                    <UserPlus className="w-4 h-4" />
                  ) : (
                    <LogIn className="w-4 h-4" />
                  )}
                  {submitting
                    ? 'Aguarde...'
                    : mode === 'register'
                      ? 'Cadastrar administrador'
                      : mode === 'reset'
                        ? 'Enviar link de recuperação'
                        : 'Entrar no painel'}
                </button>

                {mode === 'login' && (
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
                )}

                {mode === 'reset' && (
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
