import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  LayoutDashboard,
  ListMusic,
  LogOut,
  Menu,
  MonitorPlay,
  Palette,
  RefreshCw,
  Server,
  ShieldAlert,
  Tv,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  DEFAULT_BRANDING,
  type DeviceConfigRecord,
  type NavSection,
  type WorkspaceBranding,
} from './types';
import { auth, logoutAccount, resendVerificationMail } from './lib/firebase';
import { getOrCreateDeviceIdentity, type DeviceIdentity } from './lib/deviceIdentity';
import { fetchDeviceConfigByIdentity } from './lib/deviceSync';
import { daysUntilIso, formatIsoPtBr } from './lib/validators';
import { useWorkspace } from './hooks/useWorkspace';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { BrandLogo } from './components/BrandLogo';
import { MediaPlayerView } from './components/MediaPlayerView';
import { OverviewView } from './components/OverviewView';
import { DevicesView } from './components/DevicesView';
import { ServersView } from './components/ServersView';
import { PlaylistsView } from './components/PlaylistsView';
import { BrandingView } from './components/BrandingView';

const IS_PLAYER_ONLY_APP = import.meta.env.VITE_APP_MODE === 'player';

const NAV_ITEMS: { key: NavSection; label: string; icon: typeof MonitorPlay }[] = [
  { key: 'overview', label: 'Visão geral', icon: LayoutDashboard },
  { key: 'devices', label: 'Dispositivos', icon: Tv },
  { key: 'servers', label: 'Servidores / DNS', icon: Server },
  { key: 'playlists', label: 'Playlists', icon: ListMusic },
  { key: 'branding', label: 'Marca', icon: Palette },
  { key: 'player', label: 'Prévia do player', icon: MonitorPlay },
];

type SyncState = 'idle' | 'syncing' | 'linked' | 'unlinked' | 'error';

function StandalonePlayerShell({ deviceIdentity }: { deviceIdentity: DeviceIdentity }) {
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [syncError, setSyncError] = useState('');
  const [syncedConfig, setSyncedConfig] = useState<DeviceConfigRecord | null>(null);
  const [pendingPlaylistUrl, setPendingPlaylistUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const branding: WorkspaceBranding = syncedConfig
    ? {
        ownerId: syncedConfig.ownerId,
        appName: syncedConfig.appName,
        tagline: syncedConfig.tagline,
        logoUrl: syncedConfig.logoUrl,
        backdropUrl: syncedConfig.backdropUrl,
        accentColor: syncedConfig.accentColor,
        supportContact: syncedConfig.supportContact,
        disclaimerText: syncedConfig.disclaimerText,
      }
    : { ownerId: 'device', ...DEFAULT_BRANDING };

  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;

  useEffect(() => {
    document.title = `${branding.appName} — Player`;
    const root = document.documentElement;
    root.style.setProperty('--accent-500', accent.primary);
    root.style.setProperty('--accent-400', accent.text);
    root.style.setProperty('--accent-soft', accent.soft);
    root.style.setProperty('--accent-border', accent.border);
  }, [branding.appName, accent]);

  const syncWithPanel = useCallback(async () => {
    setSyncState('syncing');
    setSyncError('');
    const result = await fetchDeviceConfigByIdentity(deviceIdentity);
    if (result.state === 'linked') {
      const data = result.config;
      setSyncedConfig(data);
      setSyncState('linked');
      const remaining = daysUntilIso(data.expiresAt);
      if (data.status === 'active' && remaining >= 0 && data.playlistUrl) {
        setPendingPlaylistUrl(data.playlistUrl);
      }
    } else if (result.state === 'unlinked') {
      setSyncedConfig(null);
      setSyncState('unlinked');
    } else {
      setSyncState('error');
      setSyncError(result.errorMessage);
    }
  }, [deviceIdentity]);

  useEffect(() => {
    void syncWithPanel();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncWithPanel();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [syncWithPanel]);

  const handleCopyIdentity = async () => {
    try {
      await navigator.clipboard.writeText(
        `MAC: ${deviceIdentity.macAddress}\nChave: ${deviceIdentity.deviceKey}`,
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures on restricted WebViews
    }
  };

  const isSuspended = syncedConfig?.status === 'suspended';
  const isExpired = syncedConfig ? daysUntilIso(syncedConfig.expiresAt) < 0 : false;
  const isBlocked = Boolean(syncedConfig && (isSuspended || isExpired));

  const statusLabel = (() => {
    if (syncState === 'syncing') return 'Sincronizando...';
    if (syncState === 'error') return 'Offline';
    if (!syncedConfig) return 'Não vinculado';
    if (isSuspended) return 'Suspenso';
    if (isExpired) return `Expirado (${formatIsoPtBr(syncedConfig.expiresAt)})`;
    return `Ativo até ${formatIsoPtBr(syncedConfig.expiresAt)}`;
  })();

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      <header className="sticky top-0 z-30 min-h-14 px-4 sm:px-6 py-2 border-b border-[#232A3B] bg-[#0B0E14]/95 backdrop-blur-md flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandLogo
            logoUrl={branding.logoUrl}
            appName={branding.appName}
            accentPrimary={accent.primary}
            size="sm"
          />
          <span className="font-display text-base font-bold tracking-tight text-white">
            {branding.appName}
          </span>
          <span className="text-xs text-slate-500">·</span>
          <span
            className={`text-xs font-medium ${
              syncState === 'error' || isBlocked
                ? 'text-rose-400'
                : syncedConfig
                  ? 'text-emerald-400'
                  : 'text-amber-400'
            }`}
          >
            {statusLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyIdentity()}
            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-mono text-slate-200 bg-[#121620] border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
            title="Copiar MAC e Chave do dispositivo"
          >
            <span>
              {deviceIdentity.macAddress} · {deviceIdentity.deviceKey}
            </span>
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void syncWithPanel()}
            disabled={syncState === 'syncing'}
            title="Sincronizar com o painel web"
            aria-label="Sincronizar com o painel web"
            className="p-2 text-slate-300 bg-[#121620] border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors disabled:opacity-60 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-col gap-4">
        {syncState === 'error' && syncError && (
          <div
            className="px-4 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex flex-wrap items-center justify-between gap-2"
            role="alert"
          >
            <span>{syncError}</span>
            <button
              type="button"
              onClick={() => void syncWithPanel()}
              className="underline font-medium text-rose-200 cursor-pointer"
            >
              Tentar novamente
            </button>
          </div>
        )}

        {syncState === 'unlinked' && (
          <div className="px-4 py-2.5 rounded-lg bg-[#121620] border border-[#232A3B] text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span>
              Dispositivo ainda não vinculado no painel. Cadastre o MAC{' '}
              <span className="font-mono text-white">{deviceIdentity.macAddress}</span> e Chave{' '}
              <span className="font-mono text-amber-400">{deviceIdentity.deviceKey}</span> no painel web e toque em atualizar.
            </span>
          </div>
        )}

        {syncedConfig && !isBlocked && syncedConfig.serverDns && (
          <div className="px-4 py-2 rounded-lg bg-[#121620] border border-[#232A3B] text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>
              Servidor vinculado:{' '}
              <span className="font-mono text-slate-200 break-all">{syncedConfig.serverDns}</span>
            </span>
            <span className="text-emerald-400 font-medium">Sincronizado com o painel</span>
          </div>
        )}
        {isBlocked && syncedConfig ? (
          <div className="flex-1 flex items-center justify-center py-12">
            <div className="w-full max-w-md bg-[#121620] border border-[#232A3B] rounded-xl p-7 text-center space-y-4">
              <div className="mx-auto w-11 h-11 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <h1 className="font-display text-xl font-semibold text-white">
                {isSuspended ? 'Dispositivo suspenso' : 'Licença expirada'}
              </h1>
              <p className="text-sm text-slate-400">
                {isSuspended
                  ? 'Este aparelho foi suspenso pelo administrador no painel web.'
                  : `O acesso deste dispositivo venceu em ${formatIsoPtBr(syncedConfig.expiresAt)}.`}
              </p>
              <div className="bg-[#0B0E14] border border-[#232A3B] rounded-lg p-3 font-mono text-xs text-slate-300 tabular-nums space-y-1">
                <p>MAC: {deviceIdentity.macAddress}</p>
                <p>Chave: {deviceIdentity.deviceKey}</p>
              </div>
              {syncedConfig.supportContact && (
                <p className="text-xs text-slate-300">Suporte: {syncedConfig.supportContact}</p>
              )}
              <button
                type="button"
                onClick={() => void syncWithPanel()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Verificar novamente
              </button>
            </div>
          </div>
        ) : (
          <MediaPlayerView
            branding={branding}
            savedPlaylists={
              syncedConfig?.playlistUrl
                ? [
                    {
                      id: 'panel-assigned',
                      ownerId: syncedConfig.ownerId,
                      name: 'Lista vinculada pelo painel',
                      url: syncedConfig.playlistUrl,
                      description: syncedConfig.serverDns || '',
                    },
                  ]
                : []
            }
            deviceIdentity={deviceIdentity}
            initialPlaylistUrl={pendingPlaylistUrl}
            onConsumeInitialUrl={() => setPendingPlaylistUrl(null)}
            guestMode={!syncedConfig}
          />
        )}
      </main>
    </div>
  );
}

function AdminWorkspaceShell({ deviceIdentity }: { deviceIdentity: DeviceIdentity }) {
  const workspace = useWorkspace();
  const [section, setSection] = useState<NavSection>('overview');
  const [previewPlayerMode, setPreviewPlayerMode] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingPlayerUrl, setPendingPlayerUrl] = useState<string | null>(null);
  const [verifyFeedback, setVerifyFeedback] = useState('');
  const [checkingVerify, setCheckingVerify] = useState(false);

  const accent = ACCENT_PRESETS[workspace.branding.accentColor] ?? ACCENT_PRESETS.amber;

  useEffect(() => {
    document.title = `${workspace.branding.appName} — Painel Administrativo Web`;
    const root = document.documentElement;
    root.style.setProperty('--accent-500', accent.primary);
    root.style.setProperty('--accent-400', accent.text);
    root.style.setProperty('--accent-soft', accent.soft);
    root.style.setProperty('--accent-border', accent.border);
  }, [workspace.branding.appName, accent]);

  if (!workspace.authReady) {
    return (
      <div className="min-h-screen bg-[#0B0E14] text-slate-400 flex items-center justify-center text-sm">
        Inicializando...
      </div>
    );
  }

  if ((!workspace.user || !workspace.emailVerified) && previewPlayerMode) {
    return (
      <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
        <header className="sticky top-0 z-30 h-14 px-4 md:px-8 border-b border-[#232A3B] bg-[#0B0E14]/95 backdrop-blur-md flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setPreviewPlayerMode(false)}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BrandLogo appName={workspace.branding.appName} accentPrimary={accent.primary} size="sm" />
            <span className="font-display text-base font-bold tracking-tight text-white">
              {workspace.branding.appName}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPreviewPlayerMode(false)}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            Voltar ao Painel Web
          </button>
        </header>

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 md:px-8 py-6">
          <MediaPlayerView
            branding={workspace.branding}
            savedPlaylists={[]}
            deviceIdentity={deviceIdentity}
            guestMode
          />
        </main>
      </div>
    );
  }

  if (!workspace.user) {
    return (
      <AuthGate
        deviceIdentity={deviceIdentity}
        onOpenDevicePlayer={() => setPreviewPlayerMode(true)}
      />
    );
  }

  if (!workspace.emailVerified) {
    const handleResend = async () => {
      setVerifyFeedback('');
      try {
        await resendVerificationMail(workspace.user!);
        setVerifyFeedback('E-mail de confirmação reenviado. Verifique sua caixa de entrada.');
      } catch {
        setVerifyFeedback('Aguarde alguns instantes antes de reenviar o e-mail.');
      }
    };

    const handleRefreshVerification = async () => {
      setCheckingVerify(true);
      setVerifyFeedback('');
      try {
        await auth.currentUser?.reload();
        await auth.currentUser?.getIdToken(true);
        if (auth.currentUser?.emailVerified) {
          window.location.reload();
        } else {
          setVerifyFeedback('E-mail ainda não confirmado. Clique no link enviado para sua caixa.');
        }
      } catch {
        setVerifyFeedback('Não foi possível atualizar o status agora.');
      } finally {
        setCheckingVerify(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#121620] border border-[#232A3B] rounded-xl p-7 text-center space-y-4">
          <h1 className="font-display text-xl font-semibold text-white">Confirme seu e-mail</h1>
          <p className="text-sm text-slate-400">
            Enviamos um link de verificação para{' '}
            <span className="text-slate-200 font-medium">{workspace.user.email}</span>. Confirme
            para desbloquear o painel administrativo.
          </p>

          {verifyFeedback && (
            <p className="text-xs text-amber-400" role="status">
              {verifyFeedback}
            </p>
          )}

          <div className="flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => void handleRefreshVerification()}
              disabled={checkingVerify}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingVerify ? 'animate-spin' : ''}`} />
              Já verifiquei, atualizar
            </button>
            <button
              type="button"
              onClick={() => void handleResend()}
              className="w-full px-4 py-2 text-xs font-medium text-slate-200 border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer"
            >
              Reenviar e-mail de verificação
            </button>
            <button
              type="button"
              onClick={() => void logoutAccount()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair da conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleOpenPlaylistInPlayer = (url: string) => {
    setPendingPlayerUrl(url);
    setSection('player');
  };

  const navigate = (next: NavSection) => {
    setSection(next);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex">
      <aside className="hidden lg:flex w-60 shrink-0 flex-col border-r border-[#232A3B] bg-[#0D1119] sticky top-0 h-screen">
        <div className="h-16 px-5 border-b border-[#232A3B] flex items-center gap-2.5">
          <BrandLogo
            logoUrl={workspace.branding.logoUrl}
            appName={workspace.branding.appName}
            accentPrimary={accent.primary}
            size="sm"
          />
          <span className="font-display text-base font-bold tracking-tight text-white truncate">
            {workspace.branding.appName}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Navegação principal">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = section === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => navigate(key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#181F2D] text-white'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
                }`}
              >
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={active ? { color: accent.text } : undefined}
                />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#232A3B] space-y-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-200 truncate">
              {workspace.user.displayName || 'Administrador'}
            </p>
            <p className="text-xs text-slate-500 truncate">{workspace.user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void logoutAccount()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 border border-[#232A3B] hover:border-slate-500 hover:text-white rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair da conta
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden sticky top-0 z-30 h-14 px-4 border-b border-[#232A3B] bg-[#0B0E14]/95 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo
              logoUrl={workspace.branding.logoUrl}
              appName={workspace.branding.appName}
              accentPrimary={accent.primary}
              size="sm"
            />
            <span className="font-display text-base font-bold tracking-tight text-white truncate">
              {workspace.branding.appName}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menu"
            className="p-2 text-slate-300 hover:text-white rounded-lg cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
        </header>

        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-black/65"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 w-64 max-w-[82vw] bg-[#0D1119] border-r border-[#232A3B] flex flex-col">
              <div className="h-14 px-4 border-b border-[#232A3B] flex items-center justify-between gap-2">
                <span className="font-display text-base font-bold text-white truncate">
                  {workspace.branding.appName}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Fechar menu"
                  className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1">
                {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
                  const active = section === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => navigate(key)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                        active ? 'bg-[#181F2D] text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Icon
                        className="w-4 h-4 shrink-0"
                        style={active ? { color: accent.text } : undefined}
                      />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-[#232A3B] space-y-3">
                <p className="text-xs text-slate-400 truncate">{workspace.user.email}</p>
                <button
                  type="button"
                  onClick={() => void logoutAccount()}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 border border-[#232A3B] rounded-lg cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sair da conta
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {section === 'overview' && (
            <OverviewView
              branding={workspace.branding}
              devices={workspace.devices}
              servers={workspace.servers}
              playlists={workspace.playlists}
              loading={workspace.loadingData}
              onNavigate={setSection}
            />
          )}

          {section === 'devices' && (
            <DevicesView
              branding={workspace.branding}
              devices={workspace.devices}
              servers={workspace.servers}
              onCreate={workspace.createDevice}
              onUpdate={workspace.updateDevice}
              onRenew={workspace.renewDevice}
              onToggleStatus={workspace.toggleDeviceStatus}
              onDelete={workspace.deleteDevice}
            />
          )}

          {section === 'servers' && (
            <ServersView
              branding={workspace.branding}
              servers={workspace.servers}
              devices={workspace.devices}
              onCreate={workspace.createServer}
              onUpdate={workspace.updateServer}
              onDelete={workspace.deleteServer}
            />
          )}

          {section === 'playlists' && (
            <PlaylistsView
              branding={workspace.branding}
              playlists={workspace.playlists}
              onCreate={workspace.createPlaylist}
              onUpdate={workspace.updatePlaylist}
              onDelete={workspace.deletePlaylist}
              onOpenInPlayer={handleOpenPlaylistInPlayer}
            />
          )}

          {section === 'branding' && (
            <BrandingView branding={workspace.branding} onSave={workspace.saveBranding} />
          )}

          {section === 'player' && (
            <MediaPlayerView
              branding={workspace.branding}
              savedPlaylists={workspace.playlists}
              deviceIdentity={deviceIdentity}
              initialPlaylistUrl={pendingPlayerUrl}
              onConsumeInitialUrl={() => setPendingPlayerUrl(null)}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const deviceIdentity = useMemo(() => getOrCreateDeviceIdentity(), []);

  return (
    <ErrorBoundary>
      {IS_PLAYER_ONLY_APP ? (
        <StandalonePlayerShell deviceIdentity={deviceIdentity} />
      ) : (
        <AdminWorkspaceShell deviceIdentity={deviceIdentity} />
      )}
    </ErrorBoundary>
  );
}
