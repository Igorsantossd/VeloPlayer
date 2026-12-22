import { useState } from 'react';
import { LogIn, MonitorPlay, ShieldCheck } from 'lucide-react';
import { loginWithGoogle } from '../lib/firebase';
import { ACCENT_PRESETS, DEFAULT_BACKDROP_PATH } from '../types';
import { BrandLogo } from './BrandLogo';

interface AuthGateProps {
  onOpenGuestPlayer: () => void;
}

export function AuthGate({ onOpenGuestPlayer }: AuthGateProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');

  const accent = ACCENT_PRESETS.amber;

  const handleLogin = async () => {
    setError('');
    setSigningIn(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('popup-closed-by-user')) {
        setError('Login cancelado. Clique novamente para entrar com sua conta Google.');
      } else {
        setError('Não foi possível autenticar com o Google. Verifique pop-ups e tente novamente.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <img
          src={DEFAULT_BACKDROP_PATH}
          alt="Ambiente de exibição em sala escura minimalista"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-45"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0E14] via-[#0B0E14]/75 to-[#0B0E14]/55" />
      </div>

      <header className="relative z-10 flex items-center justify-between gap-8 px-6 md:px-10 py-5 border-b border-white/10">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandLogo appName="VeloPlayer" accentPrimary={accent.primary} size="sm" />
          <span className="font-display text-lg font-bold tracking-tight text-white">VeloPlayer</span>
        </div>

        <button
          type="button"
          onClick={onOpenGuestPlayer}
          className="text-sm font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Player local
        </button>
      </header>

      <main className="relative z-10 flex-1 flex items-center px-6 md:px-10 py-14">
        <div className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7">
            <p className="text-sm font-medium text-amber-400 mb-4">
              Player white-label e painel administrativo
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white leading-[1.08] [text-wrap:balance] max-w-2xl">
              Gerencie marca, dispositivos e servidores DNS em um só lugar.
            </h1>
            <p className="mt-5 text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              Reprodutor de mídia vazio, pronto para receber apenas playlists M3U/HLS próprias ou
              autorizadas. Personalize identidade visual, cadastre acessos por MAC e troque DNS em
              massa com persistência em nuvem.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleLogin}
                disabled={signingIn}
                className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {signingIn ? 'Conectando...' : 'Entrar com Google'}
              </button>

              <button
                type="button"
                onClick={onOpenGuestPlayer}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-slate-200 border border-white/20 hover:border-white/40 hover:bg-white/5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MonitorPlay className="w-4 h-4" />
                Abrir player vazio
              </button>
            </div>

            {error && (
              <p className="mt-4 text-sm text-rose-400 max-w-lg" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="lg:col-span-5">
            <div className="bg-[#121620]/90 backdrop-blur-md border border-[#232A3B] rounded-xl p-6 md:p-7 space-y-5">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  O que está incluído no painel
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  Cada conta opera seu próprio ambiente isolado e privado.
                </p>
              </div>

              <div className="divide-y divide-[#232A3B] text-sm">
                <div className="py-3.5">
                  <p className="font-medium text-slate-100">Player HLS vazio</p>
                  <p className="text-slate-400 mt-0.5">
                    Importe arquivo .m3u local, link autorizado ou adicione fluxos manuais.
                  </p>
                </div>
                <div className="py-3.5">
                  <p className="font-medium text-slate-100">Gestão por MAC e validade</p>
                  <p className="text-slate-400 mt-0.5">
                    Geração de MAC e chave, renovação rápida (+30, +90, +365 dias) e suspensão.
                  </p>
                </div>
                <div className="py-3.5">
                  <p className="font-medium text-slate-100">Troca em massa de DNS</p>
                  <p className="text-slate-400 mt-0.5">
                    Atualize a URL de um servidor e sincronize todos os dispositivos vinculados.
                  </p>
                </div>
                <div className="py-3.5">
                  <p className="font-medium text-slate-100">Identidade white-label</p>
                  <p className="text-slate-400 mt-0.5">
                    Altere nome, logotipo, cor de destaque, imagem de fundo e aviso legal.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 pt-2 text-xs text-slate-400 border-t border-[#232A3B]">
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
