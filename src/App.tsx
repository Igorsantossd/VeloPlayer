import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  BellRing,
  Briefcase,
  Building2,
  Check,
  Copy,
  DownloadCloud,
  LayoutDashboard,
  ListMusic,
  LogOut,
  Menu,
  MonitorPlay,
  Palette,
  QrCode,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldBan,
  Tv,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  DEFAULT_BRANDING,
  DEFAULT_FIRST_ACCESS_BACKDROP_PATH,
  type ConcurrentSessionRecord,
  type DeviceConfigRecord,
  type NavSection,
  type WorkspaceBranding,
} from './types';
import futuristicBackdropAsset from './assets/images/futuristic_player_backdrop_1798118430180.jpg';
import christianBackdropAsset from './assets/images/christian_theme_backdrop_1798121775713.jpg';
import {
  applyDeviceEnvironmentToDom,
  detectDeviceEnvironment,
  tryEnterImmersiveFullscreen,
  type DeviceEnvironmentInfo,
} from './lib/deviceEnvironment';
import { auth, logoutAccount, resendVerificationMail } from './lib/firebase';
import {
  getOrCreateDeviceIdentity,
  persistRecoveredDeviceIdentity,
  resolvePersistentDeviceIdentity,
  type DeviceIdentity,
} from './lib/deviceIdentity';
import { fetchDeviceConfigByIdentity, sendDevicePresenceHeartbeat } from './lib/deviceSync';
import {
  bindDeviceIpToIdentity,
  evaluateAccessPolicy,
  fetchClientGeoInfo,
  fetchDeviceIdentityByIp,
  fetchPublicOfferFromFirestore,
  fetchPublicSecurityPolicy,
  isRecoverablePublicIp,
  recordMacAccessLog,
  type ClientGeoInfo,
} from './lib/ipSecurity';
import {
  fetchClientPixOffer,
  formatCurrencyBrl,
  type ClientPixOfferResponse,
} from './lib/mercadoPago';
import {
  downloadAndInstallNativeApk,
  getNativeAppInfo,
  installPendingNativeApk,
  isNativeExoPlayerAvailable,
  subscribeApkDownloadProgress,
  uninstallAndReplaceNativeApk,
  type ApkDownloadProgress,
  type NativeAppInfo,
} from './lib/nativePlayer';
import { daysUntilIso, formatIsoPtBr } from './lib/validators';
import {
  checkStandaloneClientIntegrity,
  installClientInspectionShield,
} from './lib/appIntegrity';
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
import { AppUpdatesView } from './components/AppUpdatesView';
import { PixPaymentsView } from './components/PixPaymentsView';
import { BranchesView } from './components/BranchesView';
import { BranchPortalView } from './components/BranchPortalView';
import { SecurityAccessView } from './components/SecurityAccessView';
import { ResellersView } from './components/ResellersView';
import { ResellerPortalView } from './components/ResellerPortalView';
import { StreamingEnterpriseView } from './components/StreamingEnterpriseView';
import {
  ConcurrentLimitModal,
  SupportQrModal,
} from './components/PlayerEnterpriseModals';
import {
  getOrCreateSessionId,
  registerOrHeartbeatConcurrentSession,
  removeConcurrentSession,
} from './lib/streamingEnterprise';
import { ClientPixModal } from './components/ClientPixModal';

const IS_PLAYER_ONLY_APP = import.meta.env.VITE_APP_MODE === 'player';
const IS_ADMIN_ONLY_APP = import.meta.env.VITE_APP_MODE === 'admin';

const ALL_NAV_ITEMS: { key: NavSection; label: string; icon: typeof MonitorPlay }[] = [
  { key: 'overview', label: 'Visão geral', icon: LayoutDashboard },
  { key: 'devices', label: 'Dispositivos', icon: Tv },
  { key: 'branches', label: 'Filiais', icon: Building2 },
  { key: 'resellers', label: 'Revenda', icon: Briefcase },
  { key: 'pix', label: 'PIX Automático', icon: QrCode },
  { key: 'servers', label: 'Servidores / DNS', icon: Server },
  { key: 'playlists', label: 'Playlists', icon: ListMusic },
  { key: 'security', label: 'Segurança e Acessos', icon: ShieldBan },
  { key: 'enterprise', label: 'Operação / Streaming', icon: Radio },
  { key: 'branding', label: 'Marca', icon: Palette },
  { key: 'updates', label: 'Atualização do App', icon: ArrowUpCircle },
  { key: 'player', label: 'Prévia do player', icon: MonitorPlay },
];

const NAV_ITEMS = IS_ADMIN_ONLY_APP
  ? ALL_NAV_ITEMS.filter((item) => item.key !== 'player')
  : ALL_NAV_ITEMS;

type SyncState = 'idle' | 'syncing' | 'linked' | 'unlinked' | 'error';

function StandalonePlayerShell({
  deviceIdentity,
  deviceEnv,
  onIdentityRecovered,
}: {
  deviceIdentity: DeviceIdentity;
  deviceEnv: DeviceEnvironmentInfo;
  onIdentityRecovered: (recovered: DeviceIdentity) => void;
}) {
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [syncError, setSyncError] = useState('');
  const [syncedConfig, setSyncedConfig] = useState<DeviceConfigRecord | null>(null);
  const [playlistSyncTick, setPlaylistSyncTick] = useState(0);
  const [announcementsTrigger, setAnnouncementsTrigger] = useState(0);
  const [copiedField, setCopiedField] = useState<'mac' | 'key' | 'both' | null>(null);
  const [installedApp, setInstalledApp] = useState<NativeAppInfo>({ versionCode: 1, versionName: '1.0.0' });
  const [updateDismissedCode, setUpdateDismissedCode] = useState<number | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<ApkDownloadProgress | null>(null);
  const [updateFeedback, setUpdateFeedback] = useState('');
  const [updateError, setUpdateError] = useState('');
  const [updateConflict, setUpdateConflict] = useState<{
    kind: 'signature_conflict' | 'version_downgrade';
    message: string;
  } | null>(null);
  const [selfPixOpen, setSelfPixOpen] = useState(false);
  const [pixApprovedExpiry, setPixApprovedExpiry] = useState('');
  const [firstAccessOffer, setFirstAccessOffer] = useState<ClientPixOfferResponse | null>(null);
  const [firstAccessPaid, setFirstAccessPaid] = useState(false);
  const [clientGeo, setClientGeo] = useState<ClientGeoInfo | null>(null);
  const [accessBlockedReason, setAccessBlockedReason] = useState('');
  const [integrityError, setIntegrityError] = useState('');
  const [firstAccessBackdropFailed, setFirstAccessBackdropFailed] = useState(false);
  const [supportQrOpen, setSupportQrOpen] = useState(false);
  const [concurrentBlocked, setConcurrentBlocked] = useState<ConcurrentSessionRecord[] | null>(null);
  const [sessionRetryTick, setSessionRetryTick] = useState(0);
  const sessionIdRef = useRef<string>(getOrCreateSessionId());
  const nativeUpdaterAvailable = useMemo(() => isNativeExoPlayerAvailable(), []);

  useEffect(() => {
    let active = true;
    const removeShield = installClientInspectionShield();
    void checkStandaloneClientIntegrity().then((verdict) => {
      if (active && !verdict.valid) {
        setIntegrityError(verdict.reason || 'Aplicativo não oficial ou modificado.');
      }
    });
    return () => {
      active = false;
      removeShield();
    };
  }, []);

  useEffect(() => {
    let active = true;
    void getNativeAppInfo().then((info) => {
      if (active && info) setInstalledApp(info);
    });
    const unsubscribe = subscribeApkDownloadProgress((progress) => {
      if (active) setUpdateProgress(progress);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Automatically request edge-to-edge fullscreen when opening the client app
  useEffect(() => {
    tryEnterImmersiveFullscreen();
    const onFirstGesture = () => {
      tryEnterImmersiveFullscreen();
    };
    window.addEventListener('pointerdown', onFirstGesture, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
    };
  }, []);

  const sessionStartedAtRef = useRef<number>(Date.now());

  const branding: WorkspaceBranding = syncedConfig
    ? {
        ownerId: syncedConfig.ownerId,
        appName: syncedConfig.appName,
        tagline: syncedConfig.tagline,
        logoUrl: syncedConfig.logoUrl,
        backdropUrl: syncedConfig.backdropUrl,
        firstAccessBackdropUrl:
          syncedConfig.firstAccessBackdropUrl ?? DEFAULT_FIRST_ACCESS_BACKDROP_PATH,
        accentColor: syncedConfig.accentColor,
        supportContact: syncedConfig.supportContact,
        disclaimerText: syncedConfig.disclaimerText,
        epgUrl: syncedConfig.epgUrl ?? '',
        layoutTheme: syncedConfig.layoutTheme ?? 'hub',
        announcementTitle: syncedConfig.announcementTitle ?? '',
        announcementBody: syncedConfig.announcementBody ?? '',
        announcementActive: Boolean(syncedConfig.announcementActive),
        christianThemeEnabled: Boolean(syncedConfig.christianThemeEnabled),
        backupDnsUrls: syncedConfig.backupDnsUrls ?? '',
        maxConcurrentScreens: syncedConfig.maxConcurrentScreens ?? 1,
        expiryReminderDays: syncedConfig.expiryReminderDays ?? 5,
        supportQrUrl: syncedConfig.supportQrUrl ?? '',
        termsUrl: syncedConfig.termsUrl ?? '',
        privacyUrl: syncedConfig.privacyUrl ?? '',
        officialSiteUrl: syncedConfig.officialSiteUrl ?? '',
        streamProxyEnabled: Boolean(syncedConfig.streamProxyEnabled),
        streamTokenTtlMinutes: syncedConfig.streamTokenTtlMinutes ?? 120,
        parentalControlEnabled: syncedConfig.parentalControlEnabled !== false,
        pixApiBaseUrl: syncedConfig.pixApiBaseUrl ?? '',
      }
    : { ownerId: 'device', ...DEFAULT_BRANDING };

  const isChristianTheme = Boolean(
    syncedConfig
      ? syncedConfig.christianThemeEnabled
      : firstAccessOffer?.christianThemeEnabled,
  );

  const hasActiveAnnouncement = Boolean(
    branding.announcementActive &&
      ((branding.announcementTitle ?? '').trim() || (branding.announcementBody ?? '').trim()),
  );
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;

  useEffect(() => {
    document.title = `${branding.appName} — Player`;
    const root = document.documentElement;
    root.style.setProperty('--accent-500', accent.primary);
    root.style.setProperty('--accent-400', accent.text);
    root.style.setProperty('--accent-soft', accent.soft);
    root.style.setProperty('--accent-border', accent.border);
  }, [branding.appName, accent]);

  const syncWithPanel = useCallback(async (forcePlaylistReload = false) => {
    setSyncState((prev) => (prev === 'linked' ? 'linked' : 'syncing'));
    setSyncError('');
    const result = await fetchDeviceConfigByIdentity(deviceIdentity);
    if (result.state === 'linked') {
      const data = result.config;
      setSyncedConfig(data);
      setSyncState('linked');
      const remaining = daysUntilIso(data.expiresAt);
      if (forcePlaylistReload && data.status === 'active' && remaining >= 0 && data.playlistUrl) {
        setPlaylistSyncTick((n) => n + 1);
      }
    } else if (result.state === 'unlinked') {
      setSyncedConfig(null);
      setSyncState('unlinked');
    } else {
      setSyncState('error');
      setSyncError(result.errorMessage);
    }
  }, [deviceIdentity]);

  const effectiveExpiresAt =
    pixApprovedExpiry && (!syncedConfig?.expiresAt || pixApprovedExpiry > syncedConfig.expiresAt)
      ? pixApprovedExpiry
      : syncedConfig?.expiresAt ?? '';
  const isSuspended = syncedConfig?.status === 'suspended';
  const isExpired = syncedConfig ? daysUntilIso(effectiveExpiresAt) < 0 : false;
  const isRegionOrIpBlocked = Boolean(accessBlockedReason);
  const isActiveAndUnlocked = Boolean(
    syncedConfig && !isSuspended && !isExpired && !isRegionOrIpBlocked && !integrityError,
  );
  const canSelfRenewPix = Boolean(
    syncedConfig && syncedConfig.pixEnabled && !isSuspended && !isRegionOrIpBlocked,
  );
  const canFirstAccessPix = Boolean(
    !syncedConfig &&
      syncState === 'unlinked' &&
      !isRegionOrIpBlocked &&
      firstAccessOffer?.enabled &&
      firstAccessOffer?.ready,
  );

  // Check if reseller enabled first-access self-service PIX and custom futuristic backdrop
  useEffect(() => {
    if (syncedConfig || syncState !== 'unlinked') return;
    let active = true;
    const ownerHint = String(import.meta.env.VITE_OWNER_ID ?? '').trim();
    void (async () => {
      const apiOffer = await fetchClientPixOffer('', ownerHint);
      if (apiOffer) {
        if (active) setFirstAccessOffer(apiOffer);
        return;
      }
      if (!ownerHint) return;
      const fsOffer = await fetchPublicOfferFromFirestore(ownerHint);
      if (active && fsOffer) {
        setFirstAccessOffer({
          enabled: fsOffer.pixEnabled,
          ready: false,
          ownerId: fsOffer.ownerId,
          appName: fsOffer.appName,
          planTitle: fsOffer.pixPlanTitle,
          monthlyPriceCents: fsOffer.pixMonthlyPriceCents,
          monthlyDays: fsOffer.pixMonthlyDays,
          firstAccessBackdropUrl: fsOffer.firstAccessBackdropUrl,
          christianThemeEnabled: fsOffer.christianThemeEnabled,
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [syncedConfig, syncState]);

  const resolvedPolicyOwnerId =
    syncedConfig?.ownerId ||
    firstAccessOffer?.ownerId ||
    String(import.meta.env.VITE_OWNER_ID ?? '').trim();

  // Check IP / region blocking policy and register every MAC access in Firestore
  useEffect(() => {
    let active = true;
    const mac = deviceIdentity.macAddress?.trim();
    if (!mac) return;
    void (async () => {
      const geo = await fetchClientGeoInfo();
      if (!active) return;
      setClientGeo(geo);

      if (!resolvedPolicyOwnerId) return;
      const policy = await fetchPublicSecurityPolicy(resolvedPolicyOwnerId);
      if (!active) return;
      const evaluation = evaluateAccessPolicy(geo, policy);
      setAccessBlockedReason(evaluation.blocked ? evaluation.reason : '');

      void recordMacAccessLog({
        ownerId: resolvedPolicyOwnerId,
        macAddress: mac,
        deviceKey: deviceIdentity.deviceKey,
        geo,
        evaluation,
        appVersion: installedApp.versionName,
        platform: nativeUpdaterAvailable ? 'android' : 'web',
      });
    })();
    return () => {
      active = false;
    };
  }, [
    deviceIdentity.macAddress,
    deviceIdentity.deviceKey,
    resolvedPolicyOwnerId,
    installedApp.versionName,
    nativeUpdaterAvailable,
  ]);

  // Automatic IP-based MAC recovery on startup when current MAC is unlinked
  // (e.g., after reinstalling/updating the APK cleanly and losing the old generated MAC)
  const ipRecoveryAttemptedRef = useRef<string>('');
  useEffect(() => {
    if (syncedConfig || syncState !== 'unlinked') return;
    const ip = clientGeo?.ip?.trim() ?? '';
    if (!isRecoverablePublicIp(ip)) return;
    const attemptKey = `${ip}|${deviceIdentity.macAddress}`;
    if (ipRecoveryAttemptedRef.current === attemptKey) return;
    ipRecoveryAttemptedRef.current = attemptKey;

    let active = true;
    void (async () => {
      const match = await fetchDeviceIdentityByIp(ip);
      if (!active || !match) return;
      if (
        match.macAddress === deviceIdentity.macAddress &&
        match.deviceKey === deviceIdentity.deviceKey
      ) {
        return;
      }

      const candidate: DeviceIdentity = {
        macAddress: match.macAddress,
        deviceKey: match.deviceKey,
        isPersistent: true,
        source: 'recovered',
        osVersion: deviceIdentity.osVersion,
        deviceModel: deviceIdentity.deviceModel,
      };
      const verified = await fetchDeviceConfigByIdentity(candidate);
      if (!active || verified.state !== 'linked' || verified.config.status !== 'active') return;

      const persisted = persistRecoveredDeviceIdentity(candidate);
      onIdentityRecovered(persisted);
      setSyncedConfig(verified.config);
      setSyncState('linked');
      setSyncError('');
    })();
    return () => {
      active = false;
    };
  }, [
    syncedConfig,
    syncState,
    clientGeo?.ip,
    deviceIdentity.macAddress,
    deviceIdentity.deviceKey,
    deviceIdentity.osVersion,
    deviceIdentity.deviceModel,
    onIdentityRecovered,
  ]);

  // Keep IP -> MAC binding fresh whenever an active unlocked device is running
  const ipBindingSigRef = useRef<string>('');
  useEffect(() => {
    if (!isActiveAndUnlocked) return;
    const ownerId = syncedConfig?.ownerId?.trim() ?? '';
    const ip = clientGeo?.ip?.trim() ?? '';
    if (!ownerId || !isRecoverablePublicIp(ip)) return;
    const sig = `${ip}|${ownerId}|${deviceIdentity.macAddress}|${deviceIdentity.deviceKey}`;
    if (ipBindingSigRef.current === sig) return;
    ipBindingSigRef.current = sig;
    void bindDeviceIpToIdentity({
      ip,
      ownerId,
      macAddress: deviceIdentity.macAddress,
      deviceKey: deviceIdentity.deviceKey,
    });
  }, [
    isActiveAndUnlocked,
    syncedConfig?.ownerId,
    clientGeo?.ip,
    deviceIdentity.macAddress,
    deviceIdentity.deviceKey,
  ]);

  const rawFirstAccessBackdrop = (
    syncedConfig?.firstAccessBackdropUrl ||
    firstAccessOffer?.firstAccessBackdropUrl ||
    ''
  ).trim();
  const resolvedFirstAccessBackdrop = isChristianTheme
    ? christianBackdropAsset
    : rawFirstAccessBackdrop && rawFirstAccessBackdrop !== DEFAULT_FIRST_ACCESS_BACKDROP_PATH
      ? rawFirstAccessBackdrop
      : futuristicBackdropAsset;

  useEffect(() => {
    setFirstAccessBackdropFailed(false);
  }, [resolvedFirstAccessBackdrop]);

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

  // Auto-poll every 4s after first-access PIX payment, 15s while waiting, and 60s when unlocked
  useEffect(() => {
    const intervalMs = firstAccessPaid && !isActiveAndUnlocked
      ? 4000
      : isActiveAndUnlocked && syncedConfig?.playlistUrl
        ? 60000
        : 15000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncWithPanel(false);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [firstAccessPaid, isActiveAndUnlocked, syncedConfig?.playlistUrl, syncWithPanel]);

  const activeChannelRef = useRef<string>('');

  const emitPresence = useCallback(
    (channelOverride?: string) => {
      if (!isActiveAndUnlocked) return;
      const channel =
        typeof channelOverride === 'string' ? channelOverride : activeChannelRef.current;
      void sendDevicePresenceHeartbeat(deviceIdentity, {
        sessionStartedAtMs: sessionStartedAtRef.current,
        activeChannel: channel,
        appMode: 'player',
      });
    },
    [deviceIdentity, isActiveAndUnlocked],
  );

  const handleActiveChannelChange = useCallback(
    (title: string) => {
      const clean = title.trim();
      if (activeChannelRef.current === clean) return;
      activeChannelRef.current = clean;
      emitPresence(clean);
    },
    [emitPresence],
  );

  // Send real-time MAC presence heartbeat on unlock, visibility/focus/online return, and every 45s
  useEffect(() => {
    if (!isActiveAndUnlocked) return;
    emitPresence();
    const timer = window.setInterval(() => {
      emitPresence();
    }, 45000);
    const onActive = () => {
      if (document.visibilityState === 'visible') {
        emitPresence();
      }
    };
    const onOnline = () => emitPresence();
    document.addEventListener('visibilitychange', onActive);
    window.addEventListener('focus', onActive);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onActive);
      window.removeEventListener('focus', onActive);
      window.removeEventListener('online', onOnline);
    };
  }, [isActiveAndUnlocked, emitPresence]);

  // Enforce concurrent screens limit per MAC when unlocked
  const maxScreensAllowed = Math.max(1, Math.min(10, syncedConfig?.maxConcurrentScreens ?? 1));
  useEffect(() => {
    if (!isActiveAndUnlocked) {
      setConcurrentBlocked(null);
      return;
    }
    let cancelled = false;
    const runCheck = () => {
      void registerOrHeartbeatConcurrentSession(deviceIdentity, {
        sessionId: sessionIdRef.current,
        deviceModel: deviceIdentity.deviceModel || deviceEnv.deviceLabel || 'Dispositivo',
        platform: nativeUpdaterAvailable ? 'android' : 'web',
        activeChannel: activeChannelRef.current,
        maxConcurrentScreens: maxScreensAllowed,
      }).then((res) => {
        if (cancelled) return;
        setConcurrentBlocked(res.allowed ? null : res.activeSessions);
      });
    };
    runCheck();
    const timer = window.setInterval(runCheck, 60000);
    const cleanup = () => {
      void removeConcurrentSession(deviceIdentity, sessionIdRef.current);
    };
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('beforeunload', cleanup);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', cleanup);
      window.removeEventListener('beforeunload', cleanup);
    };
  }, [
    isActiveAndUnlocked,
    deviceIdentity,
    deviceEnv.deviceLabel,
    nativeUpdaterAvailable,
    maxScreensAllowed,
    sessionRetryTick,
  ]);

  const handleCopy = async (value: string, field: 'mac' | 'key' | 'both') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failures on restricted WebViews
    }
  };

  const latestVersionCode = syncedConfig?.latestVersionCode ?? 0;
  const latestVersionName = syncedConfig?.latestVersionName || '1.0.0';
  const updateUrl = (syncedConfig?.apkDownloadUrl ?? '').trim();
  const updateMandatory = Boolean(syncedConfig?.updateMandatory);
  const updateAvailable = Boolean(
    syncedConfig?.updateActive && updateUrl && latestVersionCode > installedApp.versionCode,
  );
  const showUpdateModal = updateAvailable && (updateMandatory || updateDismissedCode !== latestVersionCode);

  const handleRunApkUpdate = async () => {
    if (!updateUrl) return;
    setUpdateError('');
    setUpdateFeedback('');
    setUpdateConflict(null);
    setUpdateProgress(null);
    setUpdateBusy(true);
    try {
      const outcome = await downloadAndInstallNativeApk(updateUrl);
      if (outcome.status === 'permission_required') {
        setUpdateFeedback(
          'Ative "Permitir desta fonte" nas configurações do Android e toque em Atualizar agora novamente.',
        );
      } else if (outcome.status === 'signature_conflict' || outcome.status === 'version_downgrade') {
        setUpdateConflict({
          kind: outcome.status,
          message:
            outcome.message ||
            'Foi detectada diferença de assinatura ou versão. Use a atualização limpa abaixo para instalar sem erro de conflito.',
        });
      } else if (outcome.status === 'installer_launched') {
        setUpdateFeedback('Download concluído. Confirme o toque em "Instalar" no aviso do Android.');
      } else {
        setUpdateFeedback('Abrindo o link da nova versão no navegador do aparelho...');
        window.open(updateUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : 'Não foi possível baixar a atualização agora.',
      );
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleCleanReinstallApk = async () => {
    setUpdateError('');
    setUpdateFeedback('');
    setUpdateBusy(true);
    try {
      const res = await uninstallAndReplaceNativeApk();
      if (!res.supported) {
        setUpdateError(
          'Seu APK atual ainda é antigo. Desinstale-o manualmente e instale o novo pelo navegador.',
        );
        window.open(updateUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      setUpdateFeedback(
        res.message ||
          'Confirme a desinstalação da versão antiga e depois instale o novo APK salvo em Downloads.',
      );
    } catch (err) {
      setUpdateError(
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar a atualização limpa agora.',
      );
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleForceInstallPending = async () => {
    setUpdateError('');
    setUpdateFeedback('');
    setUpdateBusy(true);
    try {
      const status = await installPendingNativeApk();
      if (status === 'permission_required') {
        setUpdateFeedback(
          'Ative "Permitir desta fonte" nas configurações do Android e tente novamente.',
        );
      } else if (status === 'installer_launched') {
        setUpdateFeedback('Abrindo o instalador do Android...');
      } else {
        window.open(updateUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : 'Não foi possível abrir o instalador agora.',
      );
    } finally {
      setUpdateBusy(false);
    }
  };

  const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  const updateModalNode = showUpdateModal ? (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ota-update-title"
    >
      <div className="w-full max-w-md bg-[#0F1420] border border-white/15 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: accent.soft }}
          >
            <ArrowUpCircle className="w-6 h-6" style={{ color: accent.text }} />
          </div>
          <div className="min-w-0">
            <h2 id="ota-update-title" className="font-display text-lg font-bold text-white truncate">
              Nova versão disponível
            </h2>
            <p className="text-xs font-mono text-slate-400 tabular-nums">
              v{installedApp.versionName} → v{latestVersionName}
            </p>
          </div>
        </div>

        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed whitespace-pre-line max-h-36 overflow-y-auto">
          {syncedConfig?.updateNotes?.trim() ||
            'Uma nova versão do aplicativo está pronta para download com melhorias e correções.'}
        </p>

        {updateBusy && updateProgress && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono text-slate-300 tabular-nums">
              <span>Baixando APK...</span>
              <span>
                {updateProgress.percent >= 0
                  ? `${updateProgress.percent}%`
                  : formatMb(updateProgress.downloadedBytes)}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${updateProgress.percent >= 0 ? updateProgress.percent : 35}%`,
                  backgroundColor: accent.primary,
                }}
              />
            </div>
            {updateProgress.totalBytes > 0 && (
              <p className="text-[11px] font-mono text-slate-500 text-right tabular-nums">
                {formatMb(updateProgress.downloadedBytes)} / {formatMb(updateProgress.totalBytes)}
              </p>
            )}
          </div>
        )}

        {updateFeedback && (
          <p className="text-xs text-emerald-300 leading-relaxed" role="status">
            {updateFeedback}
          </p>
        )}

        {updateError && (
          <p className="text-xs text-rose-300 leading-relaxed" role="alert">
            {updateError}
          </p>
        )}

        {updateConflict && (
          <div className="rounded-xl bg-amber-950/45 border border-amber-400/35 p-3.5 space-y-2.5">
            <p className="text-xs font-semibold text-amber-200">
              {updateConflict.kind === 'signature_conflict'
                ? 'Assinatura diferente detectada (evita conflito)'
                : 'Versão anterior detectada (evita conflito)'}
            </p>
            <p className="text-xs text-amber-100/90 leading-relaxed">
              {updateConflict.message}
            </p>
            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                disabled={updateBusy}
                onClick={() => void handleCleanReinstallApk()}
                className="flex-1 min-h-[40px] px-3.5 py-2 text-xs font-semibold text-[#0B0E14] bg-amber-400 hover:bg-amber-300 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                Atualizar sem conflito (limpar antiga)
              </button>
              <button
                type="button"
                disabled={updateBusy}
                onClick={() => void handleForceInstallPending()}
                className="min-h-[40px] px-3 py-2 text-xs font-medium text-slate-200 border border-white/15 hover:border-white/30 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                Tentar direto
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={updateBusy}
            onClick={() => void handleRunApkUpdate()}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            <DownloadCloud className={`w-4 h-4 ${updateBusy ? 'animate-pulse' : ''}`} />
            {updateBusy
              ? 'Baixando...'
              : nativeUpdaterAvailable
                ? 'Atualizar agora'
                : 'Baixar APK'}
          </button>
          {!updateMandatory && !updateBusy && (
            <button
              type="button"
              onClick={() => setUpdateDismissedCode(latestVersionCode)}
              className="min-h-[44px] px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-300 border border-white/15 hover:border-white/30 rounded-lg cursor-pointer"
            >
              Depois
            </button>
          )}
        </div>
      </div>
    </div>
  ) : null;

  if (integrityError) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#03060C] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-rose-500/35 bg-[#0A1120]/95 p-6 text-center space-y-3 shadow-2xl">
          <div className="mx-auto w-12 h-12 rounded-full bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-semibold text-white">Aplicativo não autorizado</h1>
          <p className="text-sm text-slate-300 leading-relaxed">{integrityError}</p>
          <p className="text-xs text-slate-500">
            Instale apenas a versão oficial distribuída pelo administrador.
          </p>
        </div>
      </div>
    );
  }

  // Futuristic First-Access / Activation / Lock screen (landscape, admin-updatable backdrop)
  if (!isActiveAndUnlocked) {
    const title = isRegionOrIpBlocked
      ? 'Acesso bloqueado na sua rede'
      : isSuspended
        ? 'Dispositivo suspenso'
        : isExpired && syncedConfig
          ? 'Licença expirada'
          : firstAccessPaid
            ? 'Pagamento confirmado'
            : 'Ativação do dispositivo';

    const subtitle = isRegionOrIpBlocked
      ? `${accessBlockedReason}. Caso ache que seja um engano, envie o MAC e o IP abaixo ao suporte.`
      : isSuspended
        ? 'Este aparelho foi bloqueado pelo administrador no painel web.'
        : isExpired && syncedConfig
          ? `O acesso venceu em ${formatIsoPtBr(syncedConfig.expiresAt)}.`
          : firstAccessPaid
            ? 'Seu MAC e Chave foram enviados automaticamente para a área de liberados. Abrindo acesso em instantes...'
            : syncState === 'error' && syncError
              ? syncError
              : canFirstAccessPix && firstAccessOffer?.monthlyPriceCents
                ? `Ative automaticamente pagando ${formatCurrencyBrl(firstAccessOffer.monthlyPriceCents)} no PIX (${firstAccessOffer.monthlyDays ?? 30} dias) ou informe os códigos ao suporte.`
                : 'Informe o endereço MAC e a Chave abaixo ao administrador para liberar este dispositivo.';

    const geoLabel = [clientGeo?.city, clientGeo?.region, clientGeo?.countryCode]
      .filter((v): v is string => Boolean(v && v.trim()))
      .join(' · ');
    const displayAppName = syncedConfig?.appName || firstAccessOffer?.appName || branding.appName;
    const displaySupport = syncedConfig?.supportContact || '';
    const isDangerState = isRegionOrIpBlocked || isSuspended || isExpired;

    return (
      <div className="relative h-[100dvh] w-screen overflow-y-auto overflow-x-hidden bg-[#04070D] text-slate-100 flex items-center justify-center p-4 sm:p-6 md:p-8 pt-safe pb-safe px-safe">
        {!firstAccessBackdropFailed && (
          <img
            src={resolvedFirstAccessBackdrop}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            onError={() => setFirstAccessBackdropFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center opacity-80 pointer-events-none select-none"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background: isChristianTheme
              ? 'linear-gradient(180deg, rgba(4,7,13,0.52) 0%, rgba(4,7,13,0.46) 45%, rgba(4,7,13,0.88) 100%), radial-gradient(circle at 82% 20%, rgba(251,191,36,0.22), transparent 52%)'
              : `linear-gradient(180deg, rgba(4,7,13,0.68) 0%, rgba(4,7,13,0.58) 45%, rgba(4,7,13,0.92) 100%), radial-gradient(circle at 18% 18%, ${accent.soft}, transparent 50%), radial-gradient(circle at 82% 82%, rgba(56,189,248,0.14), transparent 52%)`,
          }}
        />
        {!isChristianTheme && (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none opacity-[0.06]"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(148,163,184,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.45) 1px, transparent 1px)',
              backgroundSize: '48px 48px',
            }}
          />
        )}

        <div className={`relative z-10 w-full ${deviceEnv.deviceType === 'tv' ? 'max-w-5xl' : 'max-w-4xl'}`}>
          <div
            className={`relative bg-[#080D18]/80 backdrop-blur-xl border rounded-2xl p-5 sm:p-7 md:p-9 shadow-[0_24px_80px_rgba(0,0,0,0.65)] ${
              isChristianTheme ? 'vp-christian-frame' : 'border-sky-400/20'
            }`}
          >
            <span
              aria-hidden="true"
              className={`hidden sm:block absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 rounded-tl-2xl pointer-events-none ${
                isChristianTheme ? 'border-amber-300/60' : 'border-sky-400/60'
              }`}
            />
            <span
              aria-hidden="true"
              className={`hidden sm:block absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 rounded-tr-2xl pointer-events-none ${
                isChristianTheme ? 'border-amber-300/60' : 'border-sky-400/60'
              }`}
            />
            <span
              aria-hidden="true"
              className={`hidden sm:block absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 rounded-bl-2xl pointer-events-none ${
                isChristianTheme ? 'border-amber-300/60' : 'border-sky-400/60'
              }`}
            />
            <span
              aria-hidden="true"
              className={`hidden sm:block absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 rounded-br-2xl pointer-events-none ${
                isChristianTheme ? 'border-amber-300/60' : 'border-sky-400/60'
              }`}
            />

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-6 lg:gap-10">
              <div className="flex-1 min-w-0 text-center sm:text-left space-y-3">
                <div className="inline-flex items-center justify-center sm:justify-start gap-3">
                  <BrandLogo
                    logoUrl={branding.logoUrl}
                    appName={displayAppName}
                    accentPrimary={accent.primary}
                    size="md"
                  />
                  <span className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white truncate">
                    {displayAppName}
                  </span>
                </div>

                <div className="flex items-center justify-center sm:justify-start gap-2 pt-1">
                  {isDangerState && (
                    <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
                  )}
                  <h1 className="font-display text-lg sm:text-xl lg:text-2xl font-semibold tracking-tight text-white">
                    {title}
                  </h1>
                </div>

                <p
                  className={`text-xs sm:text-sm leading-relaxed max-w-md mx-auto sm:mx-0 ${
                    syncState === 'error' || isDangerState
                      ? 'text-rose-300'
                      : 'text-slate-300/90'
                  }`}
                >
                  {subtitle}
                </p>

                {isChristianTheme && (
                  <p className="text-xs italic text-amber-200/90 max-w-md mx-auto sm:mx-0">
                    “Que a paz e a luz estejam sempre no seu lar.”
                  </p>
                )}

                <div className="pt-2 border-t border-white/10 space-y-1 text-xs text-slate-400">
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1 tabular-nums">
                    <span className="font-mono text-slate-300">v{installedApp.versionName}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="text-slate-300">
                      {deviceEnv.osLabel} · {deviceEnv.deviceLabel}
                    </span>
                    {clientGeo?.ip && clientGeo.ip !== 'desconhecido' && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="font-mono text-slate-300">IP {clientGeo.ip}</span>
                      </>
                    )}
                    {geoLabel && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span>{geoLabel}</span>
                      </>
                    )}
                  </div>
                  {deviceIdentity.isPersistent && (
                    <p
                      className={`text-[11px] ${
                        isChristianTheme ? 'text-amber-200/80' : 'text-sky-300/85'
                      }`}
                    >
                      Identidade única permanente vinculada a este dispositivo
                    </p>
                  )}
                  {displaySupport && (
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-0.5">
                      <p className="text-[11px] text-slate-300 break-words">
                        Suporte: {displaySupport}
                      </p>
                      <button
                        type="button"
                        onClick={() => setSupportQrOpen(true)}
                        className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 underline cursor-pointer"
                      >
                        Abrir QR / Termos
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="w-full sm:w-[300px] md:w-[340px] lg:w-[380px] shrink-0 space-y-3">
                <div className="bg-[#050912]/85 border border-sky-400/20 rounded-xl px-4 py-3 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-sky-300/80 uppercase tracking-wider">
                      Endereço MAC
                    </p>
                    <p className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums tracking-wider mt-0.5 break-all">
                      {deviceIdentity.macAddress}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(deviceIdentity.macAddress, 'mac')}
                    aria-label="Copiar MAC"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0 transition-colors"
                  >
                    {copiedField === 'mac' ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <div className="bg-[#050912]/85 border border-sky-400/20 rounded-xl px-4 py-3 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-sky-300/80 uppercase tracking-wider">
                      Chave do dispositivo
                    </p>
                    <p
                      className="font-mono text-lg sm:text-xl font-bold tabular-nums tracking-wider mt-0.5 break-all"
                      style={{ color: accent.text }}
                    >
                      {deviceIdentity.deviceKey}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(deviceIdentity.deviceKey, 'key')}
                    aria-label="Copiar Chave"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0 transition-colors"
                  >
                    {copiedField === 'key' ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  {(canSelfRenewPix || canFirstAccessPix) && (
                    <button
                      type="button"
                      onClick={() => setSelfPixOpen(true)}
                      className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <QrCode className="w-4 h-4 shrink-0" />
                      {canFirstAccessPix ? 'Liberar com PIX agora' : 'Renovar com PIX agora'}
                    </button>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void syncWithPanel(true)}
                      disabled={syncState === 'syncing'}
                      className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer whitespace-nowrap transition-opacity"
                      style={{ backgroundColor: accent.primary }}
                    >
                      <RefreshCw
                        className={`w-4 h-4 shrink-0 ${syncState === 'syncing' ? 'animate-spin' : ''}`}
                      />
                      {syncState === 'syncing' ? 'Verificando...' : 'Verificar liberação'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          `MAC: ${deviceIdentity.macAddress}\nChave: ${deviceIdentity.deviceKey}`,
                          'both',
                        )
                      }
                      aria-label="Copiar MAC e Chave"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-200 bg-[#050912]/85 border border-sky-400/20 hover:border-sky-400/50 rounded-xl cursor-pointer shrink-0 transition-colors"
                    >
                      {copiedField === 'both' ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        {updateModalNode}
        {supportQrOpen && (
          <SupportQrModal
            appName={displayAppName}
            supportQrUrl={syncedConfig?.supportQrUrl}
            supportContact={displaySupport}
            officialSiteUrl={syncedConfig?.officialSiteUrl}
            termsUrl={syncedConfig?.termsUrl}
            privacyUrl={syncedConfig?.privacyUrl}
            accentPrimary={accent.primary}
            onClose={() => setSupportQrOpen(false)}
          />
        )}
        {selfPixOpen && (syncedConfig || firstAccessOffer) && (
          <ClientPixModal
            config={syncedConfig}
            firstAccessOffer={firstAccessOffer}
            deviceIdentity={deviceIdentity}
            onClose={() => setSelfPixOpen(false)}
            onPaymentApproved={(nextExpiry, isNew) => {
              setPixApprovedExpiry(nextExpiry);
              if (isNew) setFirstAccessPaid(true);
              void syncWithPanel(true);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className="h-[100dvh] w-screen overflow-hidden bg-[#06080D] text-slate-100 flex flex-col"
      style={{
        backgroundImage: isChristianTheme
          ? 'radial-gradient(circle at 82% 0%, rgba(251,191,36,0.16), transparent 44%), radial-gradient(circle at 12% 100%, rgba(30,41,59,0.58), transparent 48%)'
          : `radial-gradient(circle at 12% 0%, ${accent.soft}, transparent 38%), radial-gradient(circle at 88% 100%, rgba(15, 23, 42, 0.55), transparent 45%)`,
      }}
    >
      <header className="shrink-0 z-30 pt-safe px-safe border-b border-white/[0.08] bg-[#06080D]/90 backdrop-blur-xl">
        <div className="min-h-[46px] px-3 sm:px-5 py-1 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 whitespace-nowrap min-w-0">
            <BrandLogo
              logoUrl={branding.logoUrl}
              appName={branding.appName}
              accentPrimary={accent.primary}
              size="sm"
            />
            <span className="font-display text-sm sm:text-base font-bold tracking-tight text-white truncate">
              {branding.appName}
            </span>
            <span className="hidden lg:inline text-xs text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="hidden lg:inline text-xs font-medium text-emerald-400 whitespace-nowrap tabular-nums">
              Ativo até {formatIsoPtBr(effectiveExpiresAt)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canSelfRenewPix && (
              <button
                type="button"
                onClick={() => setSelfPixOpen(true)}
                title="Renovar plano com PIX"
                aria-label="Renovar plano com PIX"
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <QrCode className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Renovar PIX</span>
              </button>
            )}
            {updateAvailable && (
              <button
                type="button"
                onClick={() => setUpdateDismissedCode(null)}
                title={`Atualizar para v${latestVersionName}`}
                aria-label={`Atualizar para v${latestVersionName}`}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Atualizar</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSupportQrOpen(true)}
              title="Suporte via QR Code e informações legais"
              aria-label="Suporte via QR Code e informações legais"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] hover:border-white/20 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <QrCode className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Suporte</span>
            </button>

            <button
              type="button"
              onClick={() => setAnnouncementsTrigger((n) => n + 1)}
              title="Avisos e comunicados"
              aria-label="Avisos e comunicados"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] hover:border-white/20 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              style={hasActiveAnnouncement ? { borderColor: accent.border } : undefined}
            >
              <BellRing
                className="w-3.5 h-3.5 shrink-0"
                style={hasActiveAnnouncement ? { color: accent.text } : undefined}
              />
              <span className="hidden sm:inline">Avisos</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleCopy(
                  `MAC: ${deviceIdentity.macAddress}\nChave: ${deviceIdentity.deviceKey}`,
                  'both',
                )
              }
              title={`Copiar MAC e Chave (${deviceIdentity.macAddress} · ${deviceIdentity.deviceKey})`}
              aria-label="Copiar MAC e Chave"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-[11px] font-mono text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] hover:border-white/20 rounded-lg whitespace-nowrap shrink-0 cursor-pointer tabular-nums transition-colors"
            >
              <span className="hidden md:inline">
                {deviceIdentity.macAddress} · {deviceIdentity.deviceKey}
              </span>
              {copiedField === 'both' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void syncWithPanel(true)}
              disabled={syncState === 'syncing'}
              title="Atualizar lista, layout e avisos"
              aria-label="Atualizar lista, layout e avisos"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] hover:border-white/20 rounded-lg disabled:opacity-60 cursor-pointer shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {(() => {
        const reminderDays = Math.max(0, Math.min(30, syncedConfig?.expiryReminderDays ?? 5));
        const remaining = daysUntilIso(effectiveExpiresAt);
        if (reminderDays <= 0 || remaining < 0 || remaining > reminderDays) return null;
        return (
          <div className="shrink-0 bg-amber-950/75 border-b border-amber-400/35 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
            <span>
              {remaining === 0
                ? 'Sua licença vence hoje!'
                : `Sua licença vence em ${remaining} dia${remaining === 1 ? '' : 's'} (${formatIsoPtBr(effectiveExpiresAt)}).`}
            </span>
            {canSelfRenewPix && (
              <button
                type="button"
                onClick={() => setSelfPixOpen(true)}
                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
              >
                Renovar agora com PIX
              </button>
            )}
          </div>
        );
      })()}

      <main className="flex-1 min-h-0 overflow-hidden w-full px-2 sm:px-3.5 py-1.5 pb-safe px-safe flex flex-col">
        {syncedConfig?.playlistUrl ? (
          <MediaPlayerView
            branding={branding}
            savedPlaylists={[
              {
                id: 'panel-assigned',
                ownerId: syncedConfig.ownerId,
                name: 'Lista liberada',
                url: syncedConfig.playlistUrl,
                description: syncedConfig.serverDns || '',
              },
            ]}
            deviceIdentity={deviceIdentity}
            reloadTrigger={playlistSyncTick}
            expiresAt={effectiveExpiresAt}
            onRefreshPanel={() => void syncWithPanel(true)}
            announcementsOpenTrigger={announcementsTrigger}
            sessionStartedAtMs={sessionStartedAtRef.current}
            onActiveChannelChange={handleActiveChannelChange}
            onOpenSupportQr={() => setSupportQrOpen(true)}
            kioskMode
          />
        ) : (
          <div className="flex-1 flex items-center justify-center py-10">
            <div className="max-w-md w-full bg-[#121620] border border-[#232A3B] rounded-xl p-6 text-center space-y-3">
              <h1 className="font-display text-lg font-semibold text-white">Acesso liberado</h1>
              <p className="text-sm text-slate-400">
                Aguardando o administrador configurar o DNS e a lista global no painel web.
              </p>
              <button
                type="button"
                onClick={() => void syncWithPanel(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Atualizar
              </button>
            </div>
          </div>
        )}
      </main>
      {updateModalNode}
      {supportQrOpen && (
        <SupportQrModal
          appName={branding.appName}
          supportQrUrl={branding.supportQrUrl}
          supportContact={branding.supportContact}
          officialSiteUrl={branding.officialSiteUrl}
          termsUrl={branding.termsUrl}
          privacyUrl={branding.privacyUrl}
          accentPrimary={accent.primary}
          onClose={() => setSupportQrOpen(false)}
        />
      )}
      {concurrentBlocked && (
        <ConcurrentLimitModal
          maxScreens={maxScreensAllowed}
          sessions={concurrentBlocked}
          currentSessionId={sessionIdRef.current}
          accentPrimary={accent.primary}
          onDisconnectSession={async (sid) => {
            await removeConcurrentSession(deviceIdentity, sid);
            setConcurrentBlocked((prev) => (prev ? prev.filter((s) => s.sessionId !== sid) : null));
            setSessionRetryTick((n) => n + 1);
          }}
          onRetry={() => setSessionRetryTick((n) => n + 1)}
        />
      )}
      {selfPixOpen && syncedConfig && (
        <ClientPixModal
          config={syncedConfig}
          deviceIdentity={deviceIdentity}
          onClose={() => setSelfPixOpen(false)}
          onPaymentApproved={(nextExpiry) => {
            setPixApprovedExpiry(nextExpiry);
            void syncWithPanel(true);
          }}
        />
      )}
    </div>
  );
}

function AdminWorkspaceShell({ deviceIdentity }: { deviceIdentity: DeviceIdentity }) {
  const workspace = useWorkspace();
  const [section, setSection] = useState<NavSection>('overview');
  const [previewPlayerMode, setPreviewPlayerMode] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingPlayerUrl, setPendingPlayerUrl] = useState<string | null>(null);
  const [pixPreselectDeviceId, setPixPreselectDeviceId] = useState<string | null>(null);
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

  if (!workspace.authReady || workspace.branchRoleLoading) {
    return (
      <div className="min-h-[100dvh] bg-[#03060C] vp-canvas-grid text-sky-300/80 flex items-center justify-center text-sm font-medium">
        Inicializando...
      </div>
    );
  }

  if (
    (!workspace.user || (!workspace.branchMember && !workspace.resellerMember && !workspace.emailVerified)) &&
    previewPlayerMode &&
    !IS_ADMIN_ONLY_APP
  ) {
    return (
      <div className="min-h-[100dvh] bg-[#03060C] text-slate-100 flex flex-col">
        <header className="sticky top-0 z-30 h-14 px-4 md:px-8 border-b border-sky-400/15 bg-[#03060C]/85 backdrop-blur-xl flex items-center justify-between gap-4">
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
            className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white rounded-xl vp-smooth whitespace-nowrap shrink-0 cursor-pointer"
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
        adminOnly={IS_ADMIN_ONLY_APP}
        onOpenDevicePlayer={() => setPreviewPlayerMode(true)}
      />
    );
  }

  if (workspace.branchMember) {
    return (
      <BranchPortalView
        member={workspace.branchMember}
        userEmail={workspace.user.email || ''}
        onLogout={logoutAccount}
      />
    );
  }

  if (workspace.resellerMember) {
    return (
      <ResellerPortalView
        member={workspace.resellerMember}
        userEmail={workspace.user.email || ''}
        onLogout={logoutAccount}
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
      <div className="min-h-[100dvh] bg-[#03060C] vp-canvas-grid text-slate-100 flex items-center justify-center p-4 sm:p-6 pt-safe pb-safe">
        <div className="max-w-md w-full vp-glass-elevated vp-corner-frame rounded-2xl p-7 text-center space-y-4">
          <h1 className="font-display text-xl font-semibold text-white">Confirme seu e-mail</h1>
          <p className="text-sm text-slate-300/90">
            Enviamos um link de verificação para{' '}
            <span className="text-white font-medium">{workspace.user.email}</span>. Confirme
            para desbloquear o painel administrativo.
          </p>

          {verifyFeedback && (
            <p className="text-xs text-sky-300" role="status">
              {verifyFeedback}
            </p>
          )}

          <div className="flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => void handleRefreshVerification()}
              disabled={checkingVerify}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 disabled:opacity-60 rounded-xl vp-smooth cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingVerify ? 'animate-spin' : ''}`} />
              Já verifiquei, atualizar
            </button>
            <button
              type="button"
              onClick={() => void handleResend()}
              className="w-full min-h-[42px] px-4 py-2 text-xs font-medium text-slate-200 border border-sky-400/20 hover:border-sky-400/45 rounded-xl vp-smooth cursor-pointer"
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

  const handleOpenPixForDevice = (deviceId: string) => {
    setPixPreselectDeviceId(deviceId);
    setSection('pix');
  };

  const navigate = (next: NavSection) => {
    setSection(next);
    setMobileMenuOpen(false);
  };

  return (
    <div className="relative min-h-[100dvh] bg-[#03060C] text-slate-100 flex">
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none vp-canvas-grid opacity-80"
      />
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none"
        style={{
          background: `radial-gradient(circle at 14% 0%, ${accent.soft}, transparent 42%), radial-gradient(circle at 86% 12%, rgba(14,165,233,0.1), transparent 44%)`,
        }}
      />

      <aside className="relative z-20 hidden lg:flex w-60 xl:w-64 shrink-0 flex-col border-r border-sky-400/15 bg-[#050A14]/82 backdrop-blur-xl sticky top-0 h-[100dvh]">
        <div className="h-16 px-5 border-b border-sky-400/15 flex items-center gap-2.5">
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
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium vp-smooth whitespace-nowrap shrink-0 cursor-pointer border ${
                  active
                    ? 'bg-sky-500/15 text-white border-sky-400/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border-transparent'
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

        <div className="p-4 border-t border-sky-400/15 space-y-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-200 truncate">
              {workspace.user.displayName || 'Administrador'}
            </p>
            <p className="text-xs text-slate-500 truncate">{workspace.user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void logoutAccount()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 border border-sky-400/20 hover:border-sky-400/45 hover:text-white rounded-xl vp-smooth cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair da conta
          </button>
        </div>
      </aside>

      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden sticky top-0 z-30 pt-safe px-safe border-b border-sky-400/15 bg-[#03060C]/85 backdrop-blur-xl">
          <div className="h-14 px-4 flex items-center justify-between gap-4">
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
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-300 hover:text-white rounded-xl cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-black/75 backdrop-blur-sm"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 w-64 max-w-[82vw] bg-[#050A14]/95 border-r border-sky-400/20 backdrop-blur-xl flex flex-col pt-safe pb-safe">
              <div className="h-14 px-4 border-b border-sky-400/15 flex items-center justify-between gap-2">
                <span className="font-display text-base font-bold text-white truncate">
                  {workspace.branding.appName}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Fechar menu"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
                  const active = section === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => navigate(key)}
                      className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium vp-smooth cursor-pointer border ${
                        active
                          ? 'bg-sky-500/15 text-white border-sky-400/30'
                          : 'text-slate-400 hover:text-slate-200 border-transparent'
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
              <div className="p-4 border-t border-sky-400/15 space-y-3">
                <p className="text-xs text-slate-400 truncate">{workspace.user.email}</p>
                <button
                  type="button"
                  onClick={() => void logoutAccount()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 border border-sky-400/20 rounded-xl cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sair da conta
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 lg:py-8 pb-safe">
          {section === 'overview' && (
            <OverviewView
              branding={workspace.branding}
              devices={workspace.devices}
              servers={workspace.servers}
              playlists={workspace.playlists}
              branchesCount={workspace.branches.length}
              resellersCount={workspace.resellers.length}
              accessLogsCount={workspace.accessLogs.length}
              presenceMap={workspace.presenceMap}
              loadingPresence={workspace.loadingPresence}
              onRefreshPresence={workspace.refreshPresence}
              loading={workspace.loadingData}
              onNavigate={setSection}
            />
          )}

          {section === 'devices' && (
            <DevicesView
              branding={workspace.branding}
              devices={workspace.devices}
              servers={workspace.servers}
              branches={workspace.branches}
              presenceMap={workspace.presenceMap}
              loadingPresence={workspace.loadingPresence}
              onRefreshPresence={workspace.refreshPresence}
              onCreate={workspace.createDevice}
              onUpdate={workspace.updateDevice}
              onRenew={workspace.renewDevice}
              onToggleStatus={workspace.toggleDeviceStatus}
              onDelete={workspace.deleteDevice}
              onOpenPix={handleOpenPixForDevice}
            />
          )}

          {section === 'branches' && (
            <BranchesView
              branding={workspace.branding}
              branches={workspace.branches}
              devices={workspace.devices}
              onCreate={workspace.createBranch}
              onUpdate={workspace.updateBranch}
              onDelete={workspace.deleteBranch}
              onResetBranchPassword={workspace.sendBranchAccessReset}
            />
          )}

          {section === 'resellers' && (
            <ResellersView
              branding={workspace.branding}
              resellers={workspace.resellers}
              plans={workspace.resellerPlans}
              onCreatePlan={workspace.createResellerPlan}
              onUpdatePlan={workspace.updateResellerPlan}
              onDeletePlan={workspace.deleteResellerPlan}
              onCreateReseller={workspace.createReseller}
              onUpdateReseller={workspace.updateReseller}
              onAdjustCredits={workspace.adjustResellerCredits}
              onDeleteReseller={workspace.deleteReseller}
            />
          )}

          {section === 'pix' && (
            <PixPaymentsView
              branding={workspace.branding}
              devices={workspace.devices}
              mercadoPagoConfig={workspace.mercadoPagoConfig}
              pixPayments={workspace.pixPayments}
              initialDeviceId={pixPreselectDeviceId}
              onConsumeInitialDevice={() => setPixPreselectDeviceId(null)}
              onSaveConfig={workspace.saveMercadoPagoConfig}
              onGeneratePix={workspace.generatePixForDevice}
              onSyncPayment={workspace.syncPixPaymentStatus}
              onCancelPayment={workspace.cancelPixPayment}
              onDeletePayment={workspace.deletePixPayment}
            />
          )}

          {section === 'servers' && (
            <ServersView
              branding={workspace.branding}
              servers={workspace.servers}
              devices={workspace.devices}
              onSaveGlobalPlaylist={workspace.saveGlobalPlaylist}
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

          {section === 'security' && (
            <SecurityAccessView
              branding={workspace.branding}
              ipRules={workspace.ipRules}
              accessLogs={workspace.accessLogs}
              onCreateRule={workspace.createIpRule}
              onToggleRule={workspace.toggleIpRule}
              onDeleteRule={workspace.deleteIpRule}
              onDeleteLog={workspace.deleteAccessLog}
            />
          )}

          {section === 'enterprise' && (
            <StreamingEnterpriseView
              branding={workspace.branding}
              broadcasts={workspace.broadcasts}
              playbackErrorLogs={workspace.playbackErrorLogs}
              onSaveSettings={workspace.saveEnterpriseSettings}
              onSendBroadcast={workspace.sendBroadcastNotice}
              onToggleBroadcast={workspace.toggleBroadcastActive}
              onDeleteBroadcast={workspace.deleteBroadcastNotice}
              onDeleteErrorLog={workspace.deletePlaybackErrorLog}
              onClearErrorLogs={workspace.clearPlaybackErrorLogs}
            />
          )}

          {section === 'branding' && (
            <BrandingView branding={workspace.branding} onSave={workspace.saveBranding} />
          )}

          {section === 'updates' && (
            <AppUpdatesView
              branding={workspace.branding}
              deviceCount={workspace.devices.length}
              onSave={workspace.saveAppUpdate}
            />
          )}

          {section === 'player' && !IS_ADMIN_ONLY_APP && (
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
  const [deviceIdentity, setDeviceIdentity] = useState<DeviceIdentity>(() =>
    getOrCreateDeviceIdentity(),
  );
  const [deviceEnv, setDeviceEnv] = useState<DeviceEnvironmentInfo>(() => {
    const detected = detectDeviceEnvironment();
    applyDeviceEnvironmentToDom(detected);
    return detected;
  });

  useEffect(() => {
    const updateEnv = () => {
      const detected = detectDeviceEnvironment();
      applyDeviceEnvironmentToDom(detected);
      setDeviceEnv(detected);
    };
    updateEnv();
    window.addEventListener('resize', updateEnv);
    window.addEventListener('orientationchange', updateEnv);
    return () => {
      window.removeEventListener('resize', updateEnv);
      window.removeEventListener('orientationchange', updateEnv);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void resolvePersistentDeviceIdentity().then((resolved) => {
      if (!active || !resolved) return;
      setDeviceIdentity((prev) =>
        prev.macAddress === resolved.macAddress &&
        prev.deviceKey === resolved.deviceKey &&
        prev.isPersistent === resolved.isPersistent
          ? prev
          : resolved,
      );
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <ErrorBoundary>
      {IS_PLAYER_ONLY_APP ? (
        <StandalonePlayerShell
          deviceIdentity={deviceIdentity}
          deviceEnv={deviceEnv}
          onIdentityRecovered={setDeviceIdentity}
        />
      ) : (
        <AdminWorkspaceShell deviceIdentity={deviceIdentity} />
      )}
    </ErrorBoundary>
  );
}
