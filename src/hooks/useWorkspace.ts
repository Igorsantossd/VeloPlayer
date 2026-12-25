import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  createBranchAuthAccount,
  createResellerAuthAccount,
  db,
  formatAuthError,
  handleFirestoreError,
  normalizeResellerUsername,
  OperationType,
  resolveResellerAuthEmail,
  sendAdminPasswordReset,
} from '../lib/firebase';
import { computeDeviceLookupHash } from '../lib/deviceIdentity';
import { fetchDevicesPresence } from '../lib/deviceSync';
import {
  cancelMercadoPagoPayment,
  createMercadoPagoPix,
  fetchMercadoPagoPaymentStatus,
  getEffectiveAdminApiBase,
  normalizePublicApiBase,
  syncMercadoPagoVaultToken,
} from '../lib/mercadoPago';
import {
  DEFAULT_BRANDING,
  SCHEMA_LIMITS,
  SCHEMA_PATTERNS,
  type AccentKey,
  type BranchMemberRecord,
  type BranchRecord,
  type BranchStatus,
  type BroadcastNoticeRecord,
  type ClientDevice,
  type ClientPixRequestRecord,
  type DeviceAccessLogRecord,
  type DevicePresenceRecord,
  type DeviceStatus,
  type IpRuleAction,
  type IpRuleRecord,
  type IpRuleType,
  type LayoutTheme,
  type MercadoPagoConfig,
  type PixPaymentRecord,
  type PixPaymentStatus,
  type PlaybackErrorLogRecord,
  type PlaylistOutput,
  type ResellerMemberRecord,
  type ResellerPlanRecord,
  type ResellerRecord,
  type ResellerStatus,
  type SavedPlaylist,
  type ServerProfile,
  type ServerStatus,
  type WorkspaceBranding,
} from '../types';
import type {
  BroadcastNoticeDraft,
  EnterpriseSettingsDraft,
} from '../components/StreamingEnterpriseView';
import {
  bindDeviceIpToIdentity,
  compilePublicSecurityPolicy,
  isRecoverablePublicIp,
  isValidIpRuleValue,
  normalizeIpRuleValue,
} from '../lib/ipSecurity';
import {
  addDaysToIso,
  buildGlobalM3uUrl,
  daysUntilIso,
  generateDocId,
  getTodayIso,
  isValidBackdropUrl,
  isValidHttpUrl,
  isValidOptionalHttpsUrl,
  isValidOptionalHttpUrl,
  normalizeMacInput,
} from '../lib/validators';

export interface BrandingDraft {
  appName: string;
  tagline: string;
  logoUrl: string;
  backdropUrl: string;
  firstAccessBackdropUrl: string;
  accentColor: AccentKey;
  supportContact: string;
  disclaimerText: string;
  layoutTheme: LayoutTheme;
  announcementTitle: string;
  announcementBody: string;
  announcementActive: boolean;
  christianThemeEnabled: boolean;
}

export interface ServerDraft {
  name: string;
  dnsUrl: string;
  notes: string;
  status: ServerStatus;
}

export interface DeviceDraft {
  macAddress: string;
  clientName: string;
  deviceKey: string;
  serverId: string;
  branchId?: string;
  resellerId?: string;
  playlistUrl: string;
  status: DeviceStatus;
  expiresAt: string;
  notes: string;
}

export interface BranchDraft {
  name: string;
  code: string;
  managerName: string;
  city: string;
  state: string;
  status: BranchStatus;
  maxDevices: number;
  notes: string;
  accessEmail?: string;
  accessPassword?: string;
  accessEnabled?: boolean;
  canAddDevices?: boolean;
  canToggleDevices?: boolean;
}

export interface IpRuleDraft {
  label: string;
  type: IpRuleType;
  value: string;
  action: IpRuleAction;
  enabled: boolean;
  notes: string;
}

export interface ResellerPlanDraft {
  name: string;
  credits: number;
  priceCents: number;
  durationDays: number;
  maxDevices: number;
  status: ResellerStatus;
  notes: string;
}

export interface ResellerDraft {
  name: string;
  contact: string;
  email: string;
  planId: string;
  creditsBalance: number;
  status: ResellerStatus;
  expiresAt: string;
  notes: string;
  accessUsername?: string;
  accessPassword?: string;
  accessEnabled?: boolean;
}

export interface PlaylistDraft {
  name: string;
  url: string;
  description: string;
}

export interface GlobalPlaylistDraft {
  globalDnsUrl: string;
  globalListUser: string;
  globalListPass: string;
  globalOutput: PlaylistOutput;
  epgUrl: string;
}

export interface AppUpdateDraft {
  latestVersionCode: number;
  latestVersionName: string;
  apkDownloadUrl: string;
  updateNotes: string;
  updateMandatory: boolean;
  updateActive: boolean;
}

export interface MercadoPagoConfigDraft {
  enabled: boolean;
  accessToken: string;
  publicKey: string;
  webhookSecret: string;
  planTitle: string;
  monthlyPriceCents: number;
  monthlyDays: number;
  payerEmail: string;
}

export interface GeneratePixDraft {
  deviceId: string;
  planTitle: string;
  amountCents: number;
  daysToAdd: number;
  payerEmail: string;
  payerName?: string;
  payerCpf?: string;
}

export const DEFAULT_MERCADOPAGO_CONFIG: Omit<MercadoPagoConfig, 'ownerId'> = {
  enabled: false,
  accessToken: '',
  publicKey: '',
  webhookSecret: '',
  planTitle: 'Pacote Mensal',
  monthlyPriceCents: 3000,
  monthlyDays: 30,
  payerEmail: '',
};

function mapMpStatusToLocal(rawStatus: string): PixPaymentStatus {
  switch (rawStatus.toLowerCase()) {
    case 'approved':
      return 'approved';
    case 'cancelled':
    case 'charged_back':
    case 'refunded':
      return 'cancelled';
    case 'rejected':
      return 'rejected';
    case 'expired':
      return 'expired';
    default:
      return 'pending';
  }
}

function resolveDeviceSyncUrls(
  branding: Pick<
    WorkspaceBranding,
    'globalDnsUrl' | 'globalListUser' | 'globalListPass' | 'globalOutput'
  >,
  deviceServerDns: string,
  devicePlaylistUrl: string,
  status: DeviceStatus,
  expiresAt: string,
): { serverDns: string; playlistUrl: string } {
  if (status === 'suspended' || daysUntilIso(expiresAt) < 0) {
    return { serverDns: '', playlistUrl: '' };
  }
  const globalDns = (branding.globalDnsUrl ?? '').trim().replace(/\/+$/, '');
  const globalUrl = buildGlobalM3uUrl(
    globalDns,
    branding.globalListUser ?? '',
    branding.globalListPass ?? '',
    branding.globalOutput ?? 'm3u8',
  );
  return {
    serverDns: deviceServerDns.trim() || globalDns,
    playlistUrl: devicePlaylistUrl.trim() || globalUrl,
  };
}

function normalizeLayoutTheme(value?: string): LayoutTheme {
  return value === 'classic' || value === 'compact' ? value : 'hub';
}

function normalizeVersionCode(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(SCHEMA_LIMITS.VERSION_CODE_MAX, Math.trunc(value)));
}

function buildDeviceConfigPayload(
  ownerId: string,
  branding: Pick<
    WorkspaceBranding,
    | 'appName'
    | 'tagline'
    | 'logoUrl'
    | 'backdropUrl'
    | 'accentColor'
    | 'supportContact'
    | 'disclaimerText'
    | 'globalDnsUrl'
    | 'globalListUser'
    | 'globalListPass'
    | 'globalOutput'
    | 'epgUrl'
    | 'layoutTheme'
    | 'announcementTitle'
    | 'announcementBody'
    | 'announcementActive'
    | 'latestVersionCode'
    | 'latestVersionName'
    | 'apkDownloadUrl'
    | 'updateNotes'
    | 'updateMandatory'
    | 'updateActive'
    | 'pixEnabled'
    | 'pixPlanTitle'
    | 'pixMonthlyPriceCents'
    | 'pixMonthlyDays'
    | 'pixApiBaseUrl'
    | 'firstAccessBackdropUrl'
    | 'christianThemeEnabled'
    | 'backupDnsUrls'
    | 'maxConcurrentScreens'
    | 'expiryReminderDays'
    | 'supportQrUrl'
    | 'termsUrl'
    | 'privacyUrl'
    | 'officialSiteUrl'
    | 'streamProxyEnabled'
    | 'streamTokenTtlMinutes'
    | 'parentalControlEnabled'
  >,
  serverDns: string,
  playlistUrl: string,
  status: DeviceStatus,
  expiresAt: string,
  branchId?: string,
  resellerId?: string,
) {
  const resolved = resolveDeviceSyncUrls(branding, serverDns, playlistUrl, status, expiresAt);
  const rawPixApiBase = (branding.pixApiBaseUrl ?? '').trim();
  const safePixApiBase = isValidOptionalHttpsUrl(rawPixApiBase, SCHEMA_LIMITS.PIX_API_URL_MAX)
    ? rawPixApiBase
    : '';
  const rawFirstBackdrop = (branding.firstAccessBackdropUrl ?? '').trim();
  const safeFirstBackdrop = isValidBackdropUrl(rawFirstBackdrop) ? rawFirstBackdrop : '';
  const cleanBranchId = (branchId ?? '').trim();
  const cleanResellerId = (resellerId ?? '').trim();
  return {
    ownerId,
    appName: branding.appName,
    tagline: branding.tagline,
    logoUrl: branding.logoUrl,
    backdropUrl: branding.backdropUrl,
    firstAccessBackdropUrl: safeFirstBackdrop,
    accentColor: branding.accentColor,
    supportContact: branding.supportContact,
    disclaimerText: branding.disclaimerText,
    serverDns: resolved.serverDns,
    branchId: SCHEMA_PATTERNS.ID.test(cleanBranchId) ? cleanBranchId : '',
    resellerId: SCHEMA_PATTERNS.ID.test(cleanResellerId) ? cleanResellerId : '',
    playlistUrl: resolved.playlistUrl,
    epgUrl: (branding.epgUrl ?? '').trim().slice(0, SCHEMA_LIMITS.EPG_URL_MAX),
    status,
    expiresAt,
    layoutTheme: normalizeLayoutTheme(branding.layoutTheme),
    announcementTitle: (branding.announcementTitle ?? '').slice(0, SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX),
    announcementBody: (branding.announcementBody ?? '').slice(0, SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX),
    announcementActive: Boolean(branding.announcementActive),
    latestVersionCode: normalizeVersionCode(branding.latestVersionCode),
    latestVersionName: (branding.latestVersionName ?? '1.0.0').slice(0, SCHEMA_LIMITS.VERSION_NAME_MAX),
    apkDownloadUrl: (branding.apkDownloadUrl ?? '').slice(0, SCHEMA_LIMITS.APK_URL_MAX),
    updateNotes: (branding.updateNotes ?? '').slice(0, SCHEMA_LIMITS.UPDATE_NOTES_MAX),
    updateMandatory: Boolean(branding.updateMandatory),
    updateActive: Boolean(branding.updateActive),
    pixEnabled: Boolean(branding.pixEnabled),
    pixPlanTitle: (branding.pixPlanTitle ?? 'Pacote Mensal').slice(0, SCHEMA_LIMITS.MP_PLAN_TITLE_MAX),
    pixMonthlyPriceCents: Math.max(
      100,
      Math.min(10000000, Math.trunc(branding.pixMonthlyPriceCents ?? 3000)),
    ),
    pixMonthlyDays: Math.max(1, Math.min(3650, Math.trunc(branding.pixMonthlyDays ?? 30))),
    pixApiBaseUrl: safePixApiBase,
    christianThemeEnabled: Boolean(branding.christianThemeEnabled),
    backupDnsUrls: (branding.backupDnsUrls ?? '').trim().slice(0, SCHEMA_LIMITS.BACKUP_DNS_URLS_MAX),
    maxConcurrentScreens: Math.max(1, Math.min(10, Math.trunc(branding.maxConcurrentScreens ?? 1))),
    expiryReminderDays: Math.max(0, Math.min(30, Math.trunc(branding.expiryReminderDays ?? 5))),
    supportQrUrl: isValidOptionalHttpUrl((branding.supportQrUrl ?? '').trim(), SCHEMA_LIMITS.LEGAL_URL_MAX)
      ? (branding.supportQrUrl ?? '').trim()
      : '',
    termsUrl: isValidOptionalHttpUrl((branding.termsUrl ?? '').trim(), SCHEMA_LIMITS.LEGAL_URL_MAX)
      ? (branding.termsUrl ?? '').trim()
      : '',
    privacyUrl: isValidOptionalHttpUrl((branding.privacyUrl ?? '').trim(), SCHEMA_LIMITS.LEGAL_URL_MAX)
      ? (branding.privacyUrl ?? '').trim()
      : '',
    officialSiteUrl: isValidOptionalHttpUrl((branding.officialSiteUrl ?? '').trim(), SCHEMA_LIMITS.LEGAL_URL_MAX)
      ? (branding.officialSiteUrl ?? '').trim()
      : '',
    streamProxyEnabled: Boolean(branding.streamProxyEnabled),
    streamTokenTtlMinutes: Math.max(10, Math.min(720, Math.trunc(branding.streamTokenTtlMinutes ?? 120))),
    parentalControlEnabled: branding.parentalControlEnabled !== false,
    updatedAt: serverTimestamp(),
  };
}

function buildPublicPixOfferPayload(
  ownerId: string,
  branding: Pick<
    WorkspaceBranding,
    | 'appName'
    | 'accentColor'
    | 'supportContact'
    | 'pixEnabled'
    | 'pixPlanTitle'
    | 'pixMonthlyPriceCents'
    | 'pixMonthlyDays'
    | 'pixApiBaseUrl'
    | 'firstAccessBackdropUrl'
    | 'christianThemeEnabled'
  >,
) {
  const rawPixApiBase = (branding.pixApiBaseUrl ?? '').trim();
  const safePixApiBase = isValidOptionalHttpsUrl(rawPixApiBase, SCHEMA_LIMITS.PIX_API_URL_MAX)
    ? rawPixApiBase
    : '';
  const rawFirstBackdrop = (branding.firstAccessBackdropUrl ?? '').trim();
  const safeFirstBackdrop = isValidBackdropUrl(rawFirstBackdrop) ? rawFirstBackdrop : '';
  return {
    ownerId,
    appName: (branding.appName || 'VeloPlayer').slice(0, SCHEMA_LIMITS.APP_NAME_MAX),
    accentColor: branding.accentColor,
    supportContact: (branding.supportContact || '').slice(0, SCHEMA_LIMITS.SUPPORT_CONTACT_MAX),
    pixEnabled: Boolean(branding.pixEnabled),
    pixPlanTitle: (branding.pixPlanTitle || 'Pacote Mensal').slice(0, SCHEMA_LIMITS.MP_PLAN_TITLE_MAX),
    pixMonthlyPriceCents: Math.max(
      100,
      Math.min(10000000, Math.trunc(branding.pixMonthlyPriceCents ?? 3000)),
    ),
    pixMonthlyDays: Math.max(1, Math.min(3650, Math.trunc(branding.pixMonthlyDays ?? 30))),
    pixApiBaseUrl: safePixApiBase,
    firstAccessBackdropUrl: safeFirstBackdrop,
    christianThemeEnabled: Boolean(branding.christianThemeEnabled),
    updatedAt: serverTimestamp(),
  };
}

export function useWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [branchMember, setBranchMember] = useState<BranchMemberRecord | null>(null);
  const [resellerMember, setResellerMember] = useState<ResellerMemberRecord | null>(null);
  const [branchRoleLoading, setBranchRoleLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [branding, setBranding] = useState<WorkspaceBranding | null>(null);
  const [servers, setServers] = useState<ServerProfile[]>([]);
  const [devices, setDevices] = useState<ClientDevice[]>([]);
  const [playlists, setPlaylists] = useState<SavedPlaylist[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [ipRules, setIpRules] = useState<IpRuleRecord[]>([]);
  const [accessLogs, setAccessLogs] = useState<DeviceAccessLogRecord[]>([]);
  const [resellerPlans, setResellerPlans] = useState<ResellerPlanRecord[]>([]);
  const [resellers, setResellers] = useState<ResellerRecord[]>([]);
  const [mercadoPagoConfig, setMercadoPagoConfig] = useState<MercadoPagoConfig | null>(null);
  const [pixPayments, setPixPayments] = useState<PixPaymentRecord[]>([]);
  const [clientPixRequests, setClientPixRequests] = useState<ClientPixRequestRecord[]>([]);
  const [broadcasts, setBroadcasts] = useState<BroadcastNoticeRecord[]>([]);
  const [playbackErrorLogs, setPlaybackErrorLogs] = useState<PlaybackErrorLogRecord[]>([]);
  const [presenceMap, setPresenceMap] = useState<Map<string, DevicePresenceRecord>>(() => new Map());
  const [loadingPresence, setLoadingPresence] = useState(false);
  const checkingPixRef = useRef<Set<string>>(new Set());
  const checkingClientReqRef = useRef<Set<string>>(new Set());
  const syncedBranchDevicesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setBranchMember(null);
        setResellerMember(null);
        setBranchRoleLoading(false);
        setAuthReady(true);
        setBranding(null);
        setServers([]);
        setDevices([]);
        setPlaylists([]);
        setBranches([]);
        setIpRules([]);
        setAccessLogs([]);
        setResellerPlans([]);
        setResellers([]);
        setMercadoPagoConfig(null);
        setPixPayments([]);
        setClientPixRequests([]);
        setBroadcasts([]);
        setPlaybackErrorLogs([]);
        setPresenceMap(new Map());
        setLoadingData(false);
        syncedBranchDevicesRef.current.clear();
        return;
      }

      setBranchRoleLoading(true);
      void (async () => {
        try {
          const [branchSnap, resellerSnap] = await Promise.all([
            getDoc(doc(db, 'branchMembers', nextUser.uid)).catch(() => null),
            getDoc(doc(db, 'resellerMembers', nextUser.uid)).catch(() => null),
          ]);
          if (!active) return;
          if (branchSnap && branchSnap.exists() && branchSnap.data()?.role === 'branch') {
            setBranchMember({
              ...(branchSnap.data() as Omit<BranchMemberRecord, 'uid'>),
              uid: nextUser.uid,
            });
          } else {
            setBranchMember(null);
          }
          if (resellerSnap && resellerSnap.exists() && resellerSnap.data()?.role === 'reseller') {
            setResellerMember({
              ...(resellerSnap.data() as Omit<ResellerMemberRecord, 'uid'>),
              uid: nextUser.uid,
            });
          } else {
            setResellerMember(null);
          }
        } catch {
          if (active) {
            setBranchMember(null);
            setResellerMember(null);
          }
        } finally {
          if (active) {
            setBranchRoleLoading(false);
            setAuthReady(true);
          }
        }
      })();
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const uid = user?.uid ?? null;
  const emailVerified = user?.emailVerified ?? false;
  const isBranchSession = Boolean(branchMember || resellerMember);

  useEffect(() => {
    if (!authReady || branchRoleLoading || !uid || !emailVerified || isBranchSession) return;

    let cancelled = false;
    setLoadingData(true);

    const workspacePath = `workspaces/${uid}`;
    const workspaceRef = doc(db, 'workspaces', uid);

    (async () => {
      try {
        const snap = await getDoc(workspaceRef);
        if (cancelled) return;
        if (snap.exists()) {
          setBranding(snap.data() as WorkspaceBranding);
        } else {
          setBranding({
            ownerId: uid,
            ...DEFAULT_BRANDING,
          });
        }
      } catch (error) {
        if (!cancelled) {
          handleFirestoreError(error, OperationType.GET, workspacePath);
        }
      }
    })();

    const serversPath = `workspaces/${uid}/servers`;
    const serversQuery = query(
      collection(db, serversPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const unsubServers = onSnapshot(
      serversQuery,
      (snapshot) => {
        const list: ServerProfile[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ServerProfile, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setServers(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, serversPath),
    );

    const devicesPath = `workspaces/${uid}/devices`;
    const devicesQuery = query(
      collection(db, devicesPath),
      where('ownerId', '==', uid),
      limit(200),
    );
    const unsubDevices = onSnapshot(
      devicesQuery,
      (snapshot) => {
        const list: ClientDevice[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ClientDevice, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.clientName.localeCompare(b.clientName, 'pt-BR'));
        setDevices(list);
        setLoadingData(false);
      },
      (error) => {
        setLoadingData(false);
        handleFirestoreError(error, OperationType.LIST, devicesPath);
      },
    );

    const playlistsPath = `workspaces/${uid}/playlists`;
    const playlistsQuery = query(
      collection(db, playlistsPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const unsubPlaylists = onSnapshot(
      playlistsQuery,
      (snapshot) => {
        const list: SavedPlaylist[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<SavedPlaylist, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setPlaylists(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, playlistsPath),
    );

    const mpPath = `workspaces/${uid}/integrations/mercadopago`;
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'workspaces', uid, 'integrations', 'mercadopago'));
        if (cancelled) return;
        if (snap.exists()) {
          const loaded = snap.data() as MercadoPagoConfig;
          setMercadoPagoConfig(loaded);
          if (loaded.enabled && loaded.accessToken) {
            void syncMercadoPagoVaultToken(loaded.accessToken, true);
          }
        } else {
          setMercadoPagoConfig({
            ownerId: uid,
            ...DEFAULT_MERCADOPAGO_CONFIG,
          });
        }
      } catch (error) {
        if (!cancelled) {
          handleFirestoreError(error, OperationType.GET, mpPath);
        }
      }
    })();

    const clientReqPath = 'clientPixRequests';
    const clientReqQuery = query(
      collection(db, clientReqPath),
      where('ownerId', '==', uid),
      limit(50),
    );
    const unsubClientReq = onSnapshot(
      clientReqQuery,
      (snapshot) => {
        const list: ClientPixRequestRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ClientPixRequestRecord, 'id'>),
          id: d.id,
        }));
        setClientPixRequests(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, clientReqPath),
    );

    const pixPath = `workspaces/${uid}/pixPayments`;
    const pixQuery = query(
      collection(db, pixPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const unsubPix = onSnapshot(
      pixQuery,
      (snapshot) => {
        const list: PixPaymentRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<PixPaymentRecord, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? 0;
          const bt = b.createdAt?.toMillis?.() ?? 0;
          if (bt !== at) return bt - at;
          return b.id.localeCompare(a.id);
        });
        setPixPayments(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, pixPath),
    );

    const branchesPath = `workspaces/${uid}/branches`;
    const branchesQuery = query(
      collection(db, branchesPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const unsubBranches = onSnapshot(
      branchesQuery,
      (snapshot) => {
        const list: BranchRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<BranchRecord, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setBranches(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, branchesPath),
    );

    const ipRulesPath = `workspaces/${uid}/ipRules`;
    const ipRulesQuery = query(
      collection(db, ipRulesPath),
      where('ownerId', '==', uid),
      limit(200),
    );
    const unsubIpRules = onSnapshot(
      ipRulesQuery,
      (snapshot) => {
        const list: IpRuleRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<IpRuleRecord, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? 0;
          const bt = b.createdAt?.toMillis?.() ?? 0;
          return bt - at;
        });
        setIpRules(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, ipRulesPath),
    );

    const accessLogsPath = 'deviceAccessLogs';
    const accessLogsQuery = query(
      collection(db, accessLogsPath),
      where('ownerId', '==', uid),
      limit(150),
    );
    const unsubAccessLogs = onSnapshot(
      accessLogsQuery,
      (snapshot) => {
        const list: DeviceAccessLogRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<DeviceAccessLogRecord, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? 0;
          const bt = b.createdAt?.toMillis?.() ?? 0;
          if (bt !== at) return bt - at;
          return b.id.localeCompare(a.id);
        });
        setAccessLogs(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, accessLogsPath),
    );

    const resellerPlansPath = `workspaces/${uid}/resellerPlans`;
    const resellerPlansQuery = query(
      collection(db, resellerPlansPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const unsubResellerPlans = onSnapshot(
      resellerPlansQuery,
      (snapshot) => {
        const list: ResellerPlanRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ResellerPlanRecord, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.priceCents - b.priceCents || a.name.localeCompare(b.name, 'pt-BR'));
        setResellerPlans(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, resellerPlansPath),
    );

    const resellersPath = `workspaces/${uid}/resellers`;
    const resellersQuery = query(
      collection(db, resellersPath),
      where('ownerId', '==', uid),
      limit(200),
    );
    const unsubResellers = onSnapshot(
      resellersQuery,
      (snapshot) => {
        const list: ResellerRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ResellerRecord, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setResellers(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, resellersPath),
    );

    const broadcastsPath = `workspaces/${uid}/broadcasts`;
    const broadcastsQuery = query(
      collection(db, broadcastsPath),
      where('ownerId', '==', uid),
      limit(50),
    );
    const unsubBroadcasts = onSnapshot(
      broadcastsQuery,
      (snapshot) => {
        const list: BroadcastNoticeRecord[] = snapshot.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const createdRaw = data.createdAt;
          const createdAtMs =
            createdRaw && typeof createdRaw === 'object' && 'toMillis' in createdRaw
              ? (createdRaw as { toMillis: () => number }).toMillis()
              : 0;
          return {
            id: d.id,
            ownerId: typeof data.ownerId === 'string' ? data.ownerId : uid,
            title: typeof data.title === 'string' ? data.title : '',
            body: typeof data.body === 'string' ? data.body : '',
            category:
              data.category === 'maintenance' || data.category === 'news' || data.category === 'billing'
                ? data.category
                : 'notice',
            active: data.active === true,
            createdAtMs,
          };
        });
        list.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
        setBroadcasts(list);
      },
      () => {
        // Non-fatal if collection empty/rules pending
      },
    );

    const errorLogsPath = 'playbackErrorLogs';
    const errorLogsQuery = query(
      collection(db, errorLogsPath),
      where('ownerId', '==', uid),
      limit(120),
    );
    const unsubErrorLogs = onSnapshot(
      errorLogsQuery,
      (snapshot) => {
        const list: PlaybackErrorLogRecord[] = snapshot.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const createdRaw = data.createdAt;
          const createdAtMs =
            createdRaw && typeof createdRaw === 'object' && 'toMillis' in createdRaw
              ? (createdRaw as { toMillis: () => number }).toMillis()
              : 0;
          return {
            id: d.id,
            ownerId: typeof data.ownerId === 'string' ? data.ownerId : uid,
            macAddress: typeof data.macAddress === 'string' ? data.macAddress : '',
            channelTitle: typeof data.channelTitle === 'string' ? data.channelTitle : '',
            streamHost: typeof data.streamHost === 'string' ? data.streamHost : '',
            errorCode: typeof data.errorCode === 'string' ? data.errorCode : 'ERROR',
            errorMessage: typeof data.errorMessage === 'string' ? data.errorMessage : '',
            appVersion: typeof data.appVersion === 'string' ? data.appVersion : '',
            deviceModel: typeof data.deviceModel === 'string' ? data.deviceModel : '',
            platform: data.platform === 'android' ? 'android' : 'web',
            createdAtMs,
          };
        });
        list.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
        setPlaybackErrorLogs(list);
      },
      () => {
        // Non-fatal diagnostic listener
      },
    );

    return () => {
      cancelled = true;
      unsubServers();
      unsubDevices();
      unsubPlaylists();
      unsubBranches();
      unsubIpRules();
      unsubAccessLogs();
      unsubResellerPlans();
      unsubResellers();
      unsubBroadcasts();
      unsubErrorLogs();
      unsubPix();
      unsubClientReq();
    };
  }, [authReady, branchRoleLoading, uid, emailVerified, isBranchSession]);

  const effectiveMercadoPago: MercadoPagoConfig = mercadoPagoConfig ?? {
    ownerId: uid ?? 'local',
    ...DEFAULT_MERCADOPAGO_CONFIG,
  };

  const defaultPixApiBase = normalizePublicApiBase(
    getEffectiveAdminApiBase() || (typeof window !== 'undefined' ? window.location.origin : ''),
  ).slice(0, SCHEMA_LIMITS.PIX_API_URL_MAX);

  // Keep public non-secret offer synced once both branding and Mercado Pago config are loaded
  const publicOfferSyncedRef = useRef<string>('');
  useEffect(() => {
    if (!uid || !emailVerified || isBranchSession || !branding || !mercadoPagoConfig) return;
    const isEnabled = Boolean(mercadoPagoConfig.enabled && mercadoPagoConfig.accessToken.trim());
    const signature = [
      uid,
      branding.appName,
      branding.accentColor,
      branding.supportContact,
      isEnabled ? '1' : '0',
      mercadoPagoConfig.planTitle,
      mercadoPagoConfig.monthlyPriceCents,
      mercadoPagoConfig.monthlyDays,
      defaultPixApiBase,
      branding.firstAccessBackdropUrl ?? '',
      branding.christianThemeEnabled ? '1' : '0',
    ].join('|');
    if (publicOfferSyncedRef.current === signature) return;
    publicOfferSyncedRef.current = signature;
    void setDoc(
      doc(db, 'publicPixOffers', uid),
      buildPublicPixOfferPayload(uid, {
        appName: branding.appName,
        accentColor: branding.accentColor,
        supportContact: branding.supportContact,
        pixEnabled: isEnabled,
        pixPlanTitle: mercadoPagoConfig.planTitle || 'Pacote Mensal',
        pixMonthlyPriceCents: mercadoPagoConfig.monthlyPriceCents || 3000,
        pixMonthlyDays: mercadoPagoConfig.monthlyDays || 30,
        pixApiBaseUrl: defaultPixApiBase.slice(0, SCHEMA_LIMITS.PIX_API_URL_MAX),
        firstAccessBackdropUrl: branding.firstAccessBackdropUrl ?? '',
        christianThemeEnabled: Boolean(branding.christianThemeEnabled),
      }),
    ).catch(() => {
      // Non-fatal background sync
    });
  }, [uid, emailVerified, branding, mercadoPagoConfig, defaultPixApiBase]);

  // Backfill IP -> MAC bindings from recent allowed access logs so previously
  // installed devices can automatically recover their registered MAC after a clean reinstall
  const ipBindingBackfillRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!uid || !emailVerified || isBranchSession) return;
    if (devices.length === 0 || accessLogs.length === 0) return;

    const activeByMac = new Map<string, ClientDevice>();
    for (const dev of devices) {
      if (dev.status !== 'active') continue;
      const mac = normalizeMacInput(dev.macAddress);
      if (mac && !activeByMac.has(mac)) {
        activeByMac.set(mac, dev);
      }
    }
    if (activeByMac.size === 0) return;

    const seenIps = new Set<string>();
    const pending: Array<{ ip: string; device: ClientDevice }> = [];
    for (const log of accessLogs) {
      if (log.action !== 'allowed') continue;
      const ip = (log.ip ?? '').trim();
      if (!isRecoverablePublicIp(ip) || seenIps.has(ip)) continue;
      const mac = normalizeMacInput(log.macAddress);
      const device = activeByMac.get(mac);
      if (!device) continue;
      seenIps.add(ip);
      const sig = `${ip}|${mac}|${device.deviceKey}`;
      if (ipBindingBackfillRef.current.has(sig)) continue;
      ipBindingBackfillRef.current.add(sig);
      pending.push({ ip, device });
      if (pending.length >= 15) break;
    }

    if (pending.length === 0) return;
    void (async () => {
      for (const item of pending) {
        await bindDeviceIpToIdentity({
          ip: item.ip,
          ownerId: uid,
          macAddress: item.device.macAddress,
          deviceKey: item.device.deviceKey,
        });
      }
    })();
  }, [uid, emailVerified, isBranchSession, devices, accessLogs]);

  const effectiveBranding: WorkspaceBranding = {
    ...(branding ?? {
      ownerId: uid ?? 'local',
      ...DEFAULT_BRANDING,
    }),
    pixEnabled: Boolean(effectiveMercadoPago.enabled && effectiveMercadoPago.accessToken.trim()),
    pixPlanTitle: effectiveMercadoPago.planTitle || 'Pacote Mensal',
    pixMonthlyPriceCents: effectiveMercadoPago.monthlyPriceCents || 3000,
    pixMonthlyDays: effectiveMercadoPago.monthlyDays || 30,
    pixApiBaseUrl: normalizePublicApiBase(
      getEffectiveAdminApiBase() || branding?.pixApiBaseUrl || defaultPixApiBase || '',
    ).slice(0, SCHEMA_LIMITS.PIX_API_URL_MAX),
  };

  const refreshPresence = useCallback(async () => {
    if (!uid || !emailVerified || isBranchSession || devices.length === 0) {
      setPresenceMap(new Map());
      return;
    }
    setLoadingPresence(true);
    try {
      const next = await fetchDevicesPresence(devices);
      setPresenceMap(next);
    } finally {
      setLoadingPresence(false);
    }
  }, [uid, emailVerified, isBranchSession, devices]);

  // Fetch presence once devices load and refresh every 20s while tab is visible (plus on focus)
  useEffect(() => {
    if (!uid || !emailVerified || isBranchSession || devices.length === 0) return;
    void refreshPresence();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshPresence();
      }
    }, 20000);
    const onFocusOrVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshPresence();
      }
    };
    document.addEventListener('visibilitychange', onFocusOrVis);
    window.addEventListener('focus', onFocusOrVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocusOrVis);
      window.removeEventListener('focus', onFocusOrVis);
    };
  }, [uid, emailVerified, isBranchSession, devices, refreshPresence]);

  // Auto-fill global DNS/playlist URL onto devices created by branch operators (who cannot read globalListPass)
  useEffect(() => {
    if (!uid || !emailVerified || isBranchSession) return;
    const globalDns = (effectiveBranding.globalDnsUrl ?? '').trim().replace(/\/+$/, '');
    const globalUrl = buildGlobalM3uUrl(
      globalDns,
      effectiveBranding.globalListUser ?? '',
      effectiveBranding.globalListPass ?? '',
      effectiveBranding.globalOutput ?? 'm3u8',
    );
    if (!globalDns || !globalUrl) return;
    const pending = devices.filter(
      (d) =>
        (d.branchId || d.resellerId) &&
        !d.serverId &&
        !d.playlistUrl &&
        !syncedBranchDevicesRef.current.has(d.id),
    );
    if (pending.length === 0) return;

    void (async () => {
      try {
        const batch = writeBatch(db);
        for (const device of pending.slice(0, 25)) {
          syncedBranchDevicesRef.current.add(device.id);
          batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
            serverDnsSnapshot: globalDns,
            playlistUrl: globalUrl,
            updatedAt: serverTimestamp(),
          });
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              effectiveBranding,
              globalDns,
              globalUrl,
              device.status,
              device.expiresAt,
              device.branchId,
              device.resellerId,
            ),
          );
        }
        await batch.commit();
      } catch {
        // Non-fatal background sync
      }
    })();
  }, [uid, emailVerified, isBranchSession, devices, effectiveBranding]);

  const saveBranding = useCallback(
    async (draft: BrandingDraft) => {
      if (!uid) throw new Error('Faça login para salvar a marca.');
      const appName = draft.appName.trim().slice(0, SCHEMA_LIMITS.APP_NAME_MAX);
      if (!appName) throw new Error('O nome do aplicativo é obrigatório.');
      const logoUrl = draft.logoUrl.trim();
      if (!isValidOptionalHttpUrl(logoUrl, SCHEMA_LIMITS.LOGO_URL_MAX)) {
        throw new Error('A URL da logo deve começar com http:// ou https:// (ou ficar vazia).');
      }
      const backdropUrl = draft.backdropUrl.trim();
      if (!isValidBackdropUrl(backdropUrl)) {
        throw new Error('A imagem de fundo deve ser um preset ou URL http(s):// válida.');
      }
      const firstAccessBackdropUrl = (draft.firstAccessBackdropUrl ?? '').trim();
      if (!isValidBackdropUrl(firstAccessBackdropUrl)) {
        throw new Error('A imagem da tela inicial deve ser uma URL http(s):// válida ou o tema padrão.');
      }

      const path = `workspaces/${uid}`;
      const ref = doc(db, 'workspaces', uid);
      try {
        const existing = await getDoc(ref);
        const payload = {
          appName,
          tagline: draft.tagline.trim().slice(0, SCHEMA_LIMITS.TAGLINE_MAX),
          logoUrl,
          backdropUrl,
          firstAccessBackdropUrl,
          accentColor: draft.accentColor,
          supportContact: draft.supportContact.trim().slice(0, SCHEMA_LIMITS.SUPPORT_CONTACT_MAX),
          disclaimerText: draft.disclaimerText.trim().slice(0, SCHEMA_LIMITS.DISCLAIMER_MAX),
          layoutTheme: normalizeLayoutTheme(draft.layoutTheme),
          announcementTitle: draft.announcementTitle
            .trim()
            .slice(0, SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX),
          announcementBody: draft.announcementBody
            .trim()
            .slice(0, SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX),
          announcementActive: Boolean(draft.announcementActive),
          christianThemeEnabled: Boolean(draft.christianThemeEnabled),
          updatedAt: serverTimestamp(),
        };

        const batch = writeBatch(db);
        if (existing.exists()) {
          batch.update(ref, payload);
        } else {
          batch.set(ref, {
            ownerId: uid,
            ...payload,
            createdAt: serverTimestamp(),
          });
        }

        // Push updated white-label branding to every registered device sync doc
        const mergedBranding = {
          ...effectiveBranding,
          ...payload,
        };
        for (const device of devices.slice(0, 200)) {
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              mergedBranding,
              device.serverDnsSnapshot,
              device.playlistUrl,
              device.status,
              device.expiresAt,
              device.branchId,
              device.resellerId,
            ),
          );
        }
        batch.set(
          doc(db, 'publicPixOffers', uid),
          buildPublicPixOfferPayload(uid, mergedBranding),
        );

        await batch.commit();

        setBranding((prev) => ({
          ...prev,
          ownerId: uid,
          appName: payload.appName,
          tagline: payload.tagline,
          logoUrl: payload.logoUrl,
          backdropUrl: payload.backdropUrl,
          firstAccessBackdropUrl: payload.firstAccessBackdropUrl,
          accentColor: payload.accentColor,
          supportContact: payload.supportContact,
          disclaimerText: payload.disclaimerText,
          layoutTheme: payload.layoutTheme,
          announcementTitle: payload.announcementTitle,
          announcementBody: payload.announcementBody,
          announcementActive: payload.announcementActive,
          christianThemeEnabled: payload.christianThemeEnabled,
          createdAt: prev?.createdAt,
          updatedAt: prev?.updatedAt,
        }));
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const saveGlobalPlaylist = useCallback(
    async (draft: GlobalPlaylistDraft, applyToAllDevices = true) => {
      if (!uid) throw new Error('Faça login para configurar a lista global.');
      const globalDnsUrl = draft.globalDnsUrl.trim().replace(/\/+$/, '');
      const globalListUser = draft.globalListUser.trim().slice(0, SCHEMA_LIMITS.GLOBAL_USER_MAX);
      const globalListPass = draft.globalListPass.trim().slice(0, SCHEMA_LIMITS.GLOBAL_PASS_MAX);
      const globalOutput: PlaylistOutput = draft.globalOutput === 'ts' ? 'ts' : 'm3u8';
      const epgUrl = (draft.epgUrl ?? '').trim();

      if (globalDnsUrl && (!isValidHttpUrl(globalDnsUrl) || globalDnsUrl.length > SCHEMA_LIMITS.DNS_URL_MAX)) {
        throw new Error('Informe um DNS válido começando com http:// ou https://.');
      }
      if (!isValidOptionalHttpUrl(epgUrl, SCHEMA_LIMITS.EPG_URL_MAX)) {
        throw new Error('Informe uma URL de EPG XMLTV válida começando com http:// ou https:// (ou deixe em branco).');
      }
      if ((globalDnsUrl || globalListUser || globalListPass) && (!globalDnsUrl || !globalListUser || !globalListPass)) {
        throw new Error('Preencha DNS, usuário e senha da lista (ou deixe os três em branco para limpar).');
      }

      const generatedUrl = buildGlobalM3uUrl(
        globalDnsUrl,
        globalListUser,
        globalListPass,
        globalOutput,
      );
      if (generatedUrl.length > SCHEMA_LIMITS.PLAYLIST_URL_MAX) {
        throw new Error('A URL gerada ultrapassa 500 caracteres. Use um DNS ou credencial mais curta.');
      }

      const path = `workspaces/${uid}`;
      const ref = doc(db, 'workspaces', uid);
      try {
        const existing = await getDoc(ref);
        const globalFields = {
          globalDnsUrl,
          globalListUser,
          globalListPass,
          globalOutput,
          epgUrl,
          updatedAt: serverTimestamp(),
        };
        const mergedBranding: WorkspaceBranding = {
          ...effectiveBranding,
          globalDnsUrl,
          globalListUser,
          globalListPass,
          globalOutput,
          epgUrl,
        };

        const batch = writeBatch(db);
        if (existing.exists()) {
          batch.update(ref, globalFields);
        } else {
          batch.set(ref, {
            ownerId: uid,
            appName: effectiveBranding.appName,
            tagline: effectiveBranding.tagline,
            logoUrl: effectiveBranding.logoUrl,
            backdropUrl: effectiveBranding.backdropUrl,
            accentColor: effectiveBranding.accentColor,
            supportContact: effectiveBranding.supportContact,
            disclaimerText: effectiveBranding.disclaimerText,
            layoutTheme: normalizeLayoutTheme(effectiveBranding.layoutTheme),
            announcementTitle: (effectiveBranding.announcementTitle ?? '').slice(
              0,
              SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX,
            ),
            announcementBody: (effectiveBranding.announcementBody ?? '').slice(
              0,
              SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX,
            ),
            announcementActive: Boolean(effectiveBranding.announcementActive),
            latestVersionCode: normalizeVersionCode(effectiveBranding.latestVersionCode),
            latestVersionName: (effectiveBranding.latestVersionName ?? '1.0.0').slice(
              0,
              SCHEMA_LIMITS.VERSION_NAME_MAX,
            ),
            apkDownloadUrl: (effectiveBranding.apkDownloadUrl ?? '').slice(
              0,
              SCHEMA_LIMITS.APK_URL_MAX,
            ),
            updateNotes: (effectiveBranding.updateNotes ?? '').slice(
              0,
              SCHEMA_LIMITS.UPDATE_NOTES_MAX,
            ),
            updateMandatory: Boolean(effectiveBranding.updateMandatory),
            updateActive: Boolean(effectiveBranding.updateActive),
            ...globalFields,
            createdAt: serverTimestamp(),
          });
        }

        let syncedCount = 0;
        for (const device of devices.slice(0, 150)) {
          const nextDns = applyToAllDevices ? globalDnsUrl : device.serverDnsSnapshot || globalDnsUrl;
          const nextUrl = applyToAllDevices ? generatedUrl : device.playlistUrl || generatedUrl;
          if (applyToAllDevices) {
            batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
              serverDnsSnapshot: nextDns,
              playlistUrl: nextUrl,
              updatedAt: serverTimestamp(),
            });
          }
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              mergedBranding,
              nextDns,
              nextUrl,
              device.status,
              device.expiresAt,
              device.branchId,
              device.resellerId,
            ),
          );
          if (device.status === 'active' && daysUntilIso(device.expiresAt) >= 0) {
            syncedCount += 1;
          }
        }

        await batch.commit();
        setBranding(mergedBranding);
        return syncedCount;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const saveAppUpdate = useCallback(
    async (draft: AppUpdateDraft) => {
      if (!uid) throw new Error('Faça login para publicar uma atualização do app.');
      const latestVersionCode = normalizeVersionCode(draft.latestVersionCode);
      if (latestVersionCode < 1) {
        throw new Error('O número da versão deve ser um inteiro igual ou maior que 1.');
      }
      const latestVersionName = draft.latestVersionName.trim().slice(0, SCHEMA_LIMITS.VERSION_NAME_MAX);
      if (!latestVersionName) {
        throw new Error('Informe o nome da versão (ex.: 1.2.0).');
      }
      const apkDownloadUrl = draft.apkDownloadUrl.trim();
      if (!isValidOptionalHttpsUrl(apkDownloadUrl, SCHEMA_LIMITS.APK_URL_MAX)) {
        throw new Error('O link direto do APK precisa começar com https://.');
      }
      if (draft.updateActive && !apkDownloadUrl) {
        throw new Error('Informe o link HTTPS direto do APK antes de ativar a atualização.');
      }
      const updateNotes = draft.updateNotes.trim().slice(0, SCHEMA_LIMITS.UPDATE_NOTES_MAX);

      const path = `workspaces/${uid}`;
      const ref = doc(db, 'workspaces', uid);
      try {
        const existing = await getDoc(ref);
        const updateFields = {
          latestVersionCode,
          latestVersionName,
          apkDownloadUrl,
          updateNotes,
          updateMandatory: Boolean(draft.updateMandatory),
          updateActive: Boolean(draft.updateActive),
          updatedAt: serverTimestamp(),
        };
        const mergedBranding: WorkspaceBranding = {
          ...effectiveBranding,
          latestVersionCode,
          latestVersionName,
          apkDownloadUrl,
          updateNotes,
          updateMandatory: Boolean(draft.updateMandatory),
          updateActive: Boolean(draft.updateActive),
        };

        const batch = writeBatch(db);
        if (existing.exists()) {
          batch.update(ref, updateFields);
        } else {
          batch.set(ref, {
            ownerId: uid,
            appName: effectiveBranding.appName,
            tagline: effectiveBranding.tagline,
            logoUrl: effectiveBranding.logoUrl,
            backdropUrl: effectiveBranding.backdropUrl,
            accentColor: effectiveBranding.accentColor,
            supportContact: effectiveBranding.supportContact,
            disclaimerText: effectiveBranding.disclaimerText,
            layoutTheme: normalizeLayoutTheme(effectiveBranding.layoutTheme),
            announcementTitle: (effectiveBranding.announcementTitle ?? '').slice(
              0,
              SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX,
            ),
            announcementBody: (effectiveBranding.announcementBody ?? '').slice(
              0,
              SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX,
            ),
            announcementActive: Boolean(effectiveBranding.announcementActive),
            ...updateFields,
            createdAt: serverTimestamp(),
          });
        }

        let pushedCount = 0;
        for (const device of devices.slice(0, 200)) {
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              mergedBranding,
              device.serverDnsSnapshot,
              device.playlistUrl,
              device.status,
              device.expiresAt,
              device.branchId,
              device.resellerId,
            ),
          );
          pushedCount += 1;
        }

        await batch.commit();
        setBranding(mergedBranding);
        return pushedCount;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const createServer = useCallback(
    async (draft: ServerDraft) => {
      if (!uid) throw new Error('Faça login para cadastrar servidores.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.SERVER_NAME_MAX);
      const dnsUrl = draft.dnsUrl.trim().replace(/\/+$/, '');
      if (!name) throw new Error('Informe um nome para o servidor.');
      if (!isValidHttpUrl(dnsUrl) || dnsUrl.length > SCHEMA_LIMITS.DNS_URL_MAX) {
        throw new Error('Informe uma URL de DNS válida (http:// ou https://).');
      }

      const id = generateDocId('srv');
      const path = `workspaces/${uid}/servers/${id}`;
      try {
        await setDoc(doc(db, 'workspaces', uid, 'servers', id), {
          ownerId: uid,
          name,
          dnsUrl,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          status: draft.status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid],
  );

  const updateServer = useCallback(
    async (serverId: string, draft: ServerDraft, syncLinkedDevices: boolean) => {
      if (!uid) throw new Error('Faça login para editar servidores.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.SERVER_NAME_MAX);
      const dnsUrl = draft.dnsUrl.trim().replace(/\/+$/, '');
      if (!name) throw new Error('Informe um nome para o servidor.');
      if (!isValidHttpUrl(dnsUrl) || dnsUrl.length > SCHEMA_LIMITS.DNS_URL_MAX) {
        throw new Error('Informe uma URL de DNS válida (http:// ou https://).');
      }

      const path = `workspaces/${uid}/servers/${serverId}`;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'servers', serverId), {
          name,
          dnsUrl,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          status: draft.status,
          updatedAt: serverTimestamp(),
        });

        let updatedCount = 0;
        if (syncLinkedDevices) {
          const linked = devices.filter((d) => d.serverId === serverId);
          for (const device of linked) {
            if (device.serverDnsSnapshot !== dnsUrl) {
              batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
                serverDnsSnapshot: dnsUrl,
                updatedAt: serverTimestamp(),
              });
              const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
              batch.set(
                doc(db, 'deviceConfigs', hash),
                buildDeviceConfigPayload(
                  uid,
                  effectiveBranding,
                  dnsUrl,
                  device.playlistUrl,
                  device.status,
                  device.expiresAt,
                  device.branchId,
                  device.resellerId,
                ),
              );
              updatedCount += 1;
            }
          }
        }
        await batch.commit();
        return updatedCount;
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const deleteServer = useCallback(
    async (serverId: string) => {
      if (!uid) throw new Error('Faça login para remover servidores.');
      const path = `workspaces/${uid}/servers/${serverId}`;
      try {
        const batch = writeBatch(db);
        const linked = devices.filter((d) => d.serverId === serverId);
        for (const device of linked) {
          batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
            serverId: '',
            serverDnsSnapshot: '',
            updatedAt: serverTimestamp(),
          });
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              effectiveBranding,
              '',
              device.playlistUrl,
              device.status,
              device.expiresAt,
              device.branchId,
              device.resellerId,
            ),
          );
        }
        batch.delete(doc(db, 'workspaces', uid, 'servers', serverId));
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const createDevice = useCallback(
    async (draft: DeviceDraft) => {
      if (!uid) throw new Error('Faça login para cadastrar dispositivos.');
      const macAddress = normalizeMacInput(draft.macAddress);
      if (!SCHEMA_PATTERNS.MAC.test(macAddress)) {
        throw new Error('MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.');
      }
      const clientName = draft.clientName.trim().slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX);
      if (!clientName) throw new Error('Informe o nome ou identificação do cliente.');
      const deviceKey = draft.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (deviceKey.length < 4 || deviceKey.length > SCHEMA_LIMITS.DEVICE_KEY_MAX) {
        throw new Error('A chave do dispositivo deve ter entre 4 e 20 caracteres.');
      }
      if (!SCHEMA_PATTERNS.DATE_ISO.test(draft.expiresAt)) {
        throw new Error('Data de vencimento inválida.');
      }
      const playlistUrl = draft.playlistUrl.trim();
      if (!isValidOptionalHttpUrl(playlistUrl, SCHEMA_LIMITS.PLAYLIST_URL_MAX)) {
        throw new Error('A URL da lista deve começar com http:// ou https:// (ou ficar vazia).');
      }

      const server = servers.find((s) => s.id === draft.serverId);
      const serverId = server ? server.id : '';
      const serverDnsSnapshot = server ? server.dnsUrl : '';
      const rawBranchId = (draft.branchId ?? '').trim();
      const branchId = branches.some((b) => b.id === rawBranchId) ? rawBranchId : '';
      const rawResellerId = (draft.resellerId ?? '').trim();
      const resellerId = resellers.some((r) => r.id === rawResellerId) ? rawResellerId : '';

      const id = generateDocId('dev');
      const path = `workspaces/${uid}/devices/${id}`;
      try {
        const hash = await computeDeviceLookupHash(macAddress, deviceKey);
        const batch = writeBatch(db);
        batch.set(doc(db, 'workspaces', uid, 'devices', id), {
          ownerId: uid,
          macAddress,
          clientName,
          deviceKey,
          serverId,
          serverDnsSnapshot,
          branchId,
          resellerId,
          playlistUrl,
          status: draft.status,
          expiresAt: draft.expiresAt,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(
          doc(db, 'deviceConfigs', hash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            serverDnsSnapshot,
            playlistUrl,
            draft.status,
            draft.expiresAt,
            branchId,
            resellerId,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid, servers, branches, resellers, effectiveBranding],
  );

  const updateDevice = useCallback(
    async (deviceId: string, draft: DeviceDraft) => {
      if (!uid) throw new Error('Faça login para editar dispositivos.');
      const macAddress = normalizeMacInput(draft.macAddress);
      if (!SCHEMA_PATTERNS.MAC.test(macAddress)) {
        throw new Error('MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.');
      }
      const clientName = draft.clientName.trim().slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX);
      if (!clientName) throw new Error('Informe o nome ou identificação do cliente.');
      const deviceKey = draft.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (deviceKey.length < 4 || deviceKey.length > SCHEMA_LIMITS.DEVICE_KEY_MAX) {
        throw new Error('A chave do dispositivo deve ter entre 4 e 20 caracteres.');
      }
      if (!SCHEMA_PATTERNS.DATE_ISO.test(draft.expiresAt)) {
        throw new Error('Data de vencimento inválida.');
      }
      const playlistUrl = draft.playlistUrl.trim();
      if (!isValidOptionalHttpUrl(playlistUrl, SCHEMA_LIMITS.PLAYLIST_URL_MAX)) {
        throw new Error('A URL da lista deve começar com http:// ou https:// (ou ficar vazia).');
      }

      const server = servers.find((s) => s.id === draft.serverId);
      const serverId = server ? server.id : '';
      const serverDnsSnapshot = server ? server.dnsUrl : '';
      const rawBranchId = (draft.branchId ?? '').trim();
      const branchId = branches.some((b) => b.id === rawBranchId) ? rawBranchId : '';
      const previous = devices.find((d) => d.id === deviceId);
      const rawResellerId = (draft.resellerId ?? previous?.resellerId ?? '').trim();
      const resellerId = resellers.some((r) => r.id === rawResellerId) ? rawResellerId : '';

      const path = `workspaces/${uid}/devices/${deviceId}`;
      try {
        const nextHash = await computeDeviceLookupHash(macAddress, deviceKey);
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'devices', deviceId), {
          macAddress,
          clientName,
          deviceKey,
          serverId,
          serverDnsSnapshot,
          branchId,
          resellerId,
          playlistUrl,
          status: draft.status,
          expiresAt: draft.expiresAt,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
        if (previous) {
          const prevHash = await computeDeviceLookupHash(previous.macAddress, previous.deviceKey);
          if (prevHash !== nextHash) {
            batch.delete(doc(db, 'deviceConfigs', prevHash));
          }
        }
        batch.set(
          doc(db, 'deviceConfigs', nextHash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            serverDnsSnapshot,
            playlistUrl,
            draft.status,
            draft.expiresAt,
            branchId,
            resellerId,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, servers, branches, resellers, devices, effectiveBranding],
  );

  const renewDevice = useCallback(
    async (device: ClientDevice, daysToAdd: number) => {
      if (!uid) throw new Error('Faça login para renovar dispositivos.');
      const today = getTodayIso();
      const base = device.expiresAt > today ? device.expiresAt : today;
      const nextExpiry = addDaysToIso(base, daysToAdd);
      const path = `workspaces/${uid}/devices/${device.id}`;
      try {
        const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
          expiresAt: nextExpiry,
          status: 'active',
          updatedAt: serverTimestamp(),
        });
        batch.set(
          doc(db, 'deviceConfigs', hash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            device.serverDnsSnapshot,
            device.playlistUrl,
            'active',
            nextExpiry,
            device.branchId,
            device.resellerId,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, effectiveBranding],
  );

  const toggleDeviceStatus = useCallback(
    async (device: ClientDevice) => {
      if (!uid) throw new Error('Faça login para alterar o status.');
      const nextStatus: DeviceStatus = device.status === 'active' ? 'suspended' : 'active';
      const path = `workspaces/${uid}/devices/${device.id}`;
      try {
        const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
        batch.set(
          doc(db, 'deviceConfigs', hash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            device.serverDnsSnapshot,
            device.playlistUrl,
            nextStatus,
            device.expiresAt,
            device.branchId,
            device.resellerId,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, effectiveBranding],
  );

  const deleteDevice = useCallback(
    async (deviceId: string) => {
      if (!uid) throw new Error('Faça login para remover dispositivos.');
      const path = `workspaces/${uid}/devices/${deviceId}`;
      try {
        const target = devices.find((d) => d.id === deviceId);
        const batch = writeBatch(db);
        batch.delete(doc(db, 'workspaces', uid, 'devices', deviceId));
        if (target) {
          const hash = await computeDeviceLookupHash(target.macAddress, target.deviceKey);
          batch.delete(doc(db, 'devicePresence', hash));
          batch.delete(doc(db, 'deviceConfigs', hash));
          // Regra estrita: MAC excluído NUNCA estorna crédito para a carteira do revendedor.
          if (target.resellerId && resellers.some((r) => r.id === target.resellerId)) {
            batch.update(doc(db, 'workspaces', uid, 'resellers', target.resellerId), {
              creditsDeletedLost: increment(1),
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid, devices, resellers],
  );

  const createPlaylist = useCallback(
    async (draft: PlaylistDraft) => {
      if (!uid) throw new Error('Faça login para salvar playlists.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.PLAYLIST_NAME_MAX);
      const url = draft.url.trim();
      if (!name) throw new Error('Informe um nome para a playlist.');
      if (!isValidHttpUrl(url) || url.length > SCHEMA_LIMITS.PLAYLIST_URL_MAX) {
        throw new Error('Informe uma URL válida começando com http:// ou https://.');
      }

      const id = generateDocId('pls');
      const path = `workspaces/${uid}/playlists/${id}`;
      try {
        await setDoc(doc(db, 'workspaces', uid, 'playlists', id), {
          ownerId: uid,
          name,
          url,
          description: draft.description.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid],
  );

  const updatePlaylist = useCallback(
    async (playlistId: string, draft: PlaylistDraft) => {
      if (!uid) throw new Error('Faça login para editar playlists.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.PLAYLIST_NAME_MAX);
      const url = draft.url.trim();
      if (!name) throw new Error('Informe um nome para a playlist.');
      if (!isValidHttpUrl(url) || url.length > SCHEMA_LIMITS.PLAYLIST_URL_MAX) {
        throw new Error('Informe uma URL válida começando com http:// ou https://.');
      }

      const path = `workspaces/${uid}/playlists/${playlistId}`;
      try {
        await updateDoc(doc(db, 'workspaces', uid, 'playlists', playlistId), {
          name,
          url,
          description: draft.description.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid],
  );

  const deletePlaylist = useCallback(
    async (playlistId: string) => {
      if (!uid) throw new Error('Faça login para remover playlists.');
      const path = `workspaces/${uid}/playlists/${playlistId}`;
      try {
        await deleteDoc(doc(db, 'workspaces', uid, 'playlists', playlistId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid],
  );

  const saveMercadoPagoConfig = useCallback(
    async (draft: MercadoPagoConfigDraft) => {
      if (!uid) throw new Error('Faça login para configurar o Mercado Pago.');
      const accessToken = draft.accessToken.trim().slice(0, SCHEMA_LIMITS.MP_TOKEN_MAX);
      if (draft.enabled && !accessToken) {
        throw new Error('Informe o Access Token do Mercado Pago antes de ativar o PIX automático.');
      }
      if (accessToken && (accessToken.length < 16 || /[\s\r\n]/.test(accessToken))) {
        throw new Error('O Access Token informado não parece válido (remova espaços).');
      }
      const planTitle = draft.planTitle.trim().slice(0, SCHEMA_LIMITS.MP_PLAN_TITLE_MAX);
      if (!planTitle) {
        throw new Error('Informe um nome para o pacote mensal padrão.');
      }
      const monthlyPriceCents = Math.round(draft.monthlyPriceCents);
      if (!Number.isFinite(monthlyPriceCents) || monthlyPriceCents < 100 || monthlyPriceCents > 10000000) {
        throw new Error('O valor mensal deve ficar entre R$ 1,00 e R$ 100.000,00.');
      }
      const monthlyDays = Math.trunc(draft.monthlyDays);
      if (!Number.isFinite(monthlyDays) || monthlyDays < 1 || monthlyDays > 3650) {
        throw new Error('A quantidade de dias do pacote deve ficar entre 1 e 3650.');
      }
      const payerEmail = draft.payerEmail.trim().slice(0, SCHEMA_LIMITS.MP_PAYER_EMAIL_MAX);
      if (payerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) {
        throw new Error('Informe um e-mail padrão válido (ou deixe em branco).');
      }

      const path = `workspaces/${uid}/integrations/mercadopago`;
      const ref = doc(db, 'workspaces', uid, 'integrations', 'mercadopago');
      try {
        const existing = await getDoc(ref);
        const payload = {
          enabled: Boolean(draft.enabled),
          accessToken,
          publicKey: draft.publicKey.trim().slice(0, SCHEMA_LIMITS.MP_PUBLIC_KEY_MAX),
          webhookSecret: draft.webhookSecret.trim().slice(0, SCHEMA_LIMITS.MP_WEBHOOK_SECRET_MAX),
          planTitle,
          monthlyPriceCents,
          monthlyDays,
          payerEmail,
          updatedAt: serverTimestamp(),
        };
        const batch = writeBatch(db);
        if (existing.exists()) {
          batch.update(ref, payload);
        } else {
          batch.set(ref, {
            ownerId: uid,
            ...payload,
            createdAt: serverTimestamp(),
          });
        }

        const nextPixApiBase = normalizePublicApiBase(
          getEffectiveAdminApiBase() ||
            (typeof window !== 'undefined' ? window.location.origin : '') ||
            (effectiveBranding.pixApiBaseUrl ?? ''),
        ).slice(0, SCHEMA_LIMITS.PIX_API_URL_MAX);
        const mergedBrandingWithPix: WorkspaceBranding = {
          ...effectiveBranding,
          pixEnabled: Boolean(payload.enabled && payload.accessToken),
          pixPlanTitle: payload.planTitle,
          pixMonthlyPriceCents: payload.monthlyPriceCents,
          pixMonthlyDays: payload.monthlyDays,
          pixApiBaseUrl: nextPixApiBase,
        };
        for (const device of devices.slice(0, 200)) {
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              mergedBrandingWithPix,
              device.serverDnsSnapshot,
              device.playlistUrl,
              device.status,
              device.expiresAt,
              device.branchId,
              device.resellerId,
            ),
          );
        }
        batch.set(
          doc(db, 'publicPixOffers', uid),
          buildPublicPixOfferPayload(uid, mergedBrandingWithPix),
        );
        await batch.commit();

        await syncMercadoPagoVaultToken(payload.accessToken, payload.enabled);

        setMercadoPagoConfig((prev) => ({
          ownerId: uid,
          enabled: payload.enabled,
          accessToken: payload.accessToken,
          publicKey: payload.publicKey,
          webhookSecret: payload.webhookSecret,
          planTitle: payload.planTitle,
          monthlyPriceCents: payload.monthlyPriceCents,
          monthlyDays: payload.monthlyDays,
          payerEmail: payload.payerEmail,
          createdAt: prev?.createdAt,
          updatedAt: prev?.updatedAt,
        }));
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const generatePixForDevice = useCallback(
    async (draft: GeneratePixDraft): Promise<PixPaymentRecord> => {
      if (!uid) throw new Error('Faça login para gerar uma cobrança PIX.');
      const device = devices.find((d) => d.id === draft.deviceId);
      if (!device) throw new Error('Selecione um dispositivo válido para renovar.');

      const token = effectiveMercadoPago.accessToken.trim();
      if (!token) {
        throw new Error('Salve seu Access Token do Mercado Pago na aba de configurações.');
      }
      const planTitle = draft.planTitle.trim().slice(0, SCHEMA_LIMITS.MP_PLAN_TITLE_MAX) || 'Pacote Mensal';
      const amountCents = Math.round(draft.amountCents);
      if (!Number.isFinite(amountCents) || amountCents < 100 || amountCents > 10000000) {
        throw new Error('Valor inválido (mínimo R$ 1,00).');
      }
      const daysToAdd = Math.trunc(draft.daysToAdd);
      if (!Number.isFinite(daysToAdd) || daysToAdd < 1 || daysToAdd > 3650) {
        throw new Error('Quantidade de dias inválida (entre 1 e 3650).');
      }
      const payerEmail =
        draft.payerEmail.trim() ||
        effectiveMercadoPago.payerEmail.trim() ||
        user?.email ||
        '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) {
        throw new Error('Informe um e-mail de pagador válido para o Mercado Pago gerar o PIX.');
      }

      const id = generateDocId('pix');
      const mp = await createMercadoPagoPix({
        accessToken: token,
        amount: amountCents / 100,
        description: `${effectiveBranding.appName} - ${planTitle} (${device.clientName})`.slice(0, 120),
        payerEmail,
        payerName: draft.payerName?.trim() || undefined,
        payerCpf: draft.payerCpf?.trim() || undefined,
        externalReference: `${id}:${device.id}`,
        idempotencyKey: id,
        expiresInMinutes: 30,
      });

      const mpPaymentId = mp.mpPaymentId.replace(/[^0-9]/g, '').slice(0, 32);
      if (!mpPaymentId || mpPaymentId.length < 4) {
        throw new Error('O Mercado Pago não retornou um ID de pagamento válido.');
      }

      const safeTicketUrl = isValidOptionalHttpsUrl(mp.ticketUrl, SCHEMA_LIMITS.PIX_TICKET_URL_MAX)
        ? mp.ticketUrl.trim()
        : '';
      const qrCode = mp.qrCode.slice(0, SCHEMA_LIMITS.PIX_QR_CODE_MAX);
      const qrCodeBase64 = mp.qrCodeBase64.length <= SCHEMA_LIMITS.PIX_QR_BASE64_MAX
        ? mp.qrCodeBase64
        : '';
      const initialStatus = mapMpStatusToLocal(mp.status);
      const approvedAtIso = mp.dateApproved ? mp.dateApproved.slice(0, 40) : '';
      const expiresAtIso = mp.expiresAt ? mp.expiresAt.slice(0, 40) : '';

      const path = `workspaces/${uid}/pixPayments/${id}`;
      const recordData = {
        ownerId: uid,
        deviceId: device.id,
        clientName: device.clientName.slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX),
        macAddress: device.macAddress,
        mpPaymentId,
        planTitle,
        amountCents,
        daysToAdd,
        payerEmail: payerEmail.slice(0, SCHEMA_LIMITS.MP_PAYER_EMAIL_MAX),
        qrCode,
        qrCodeBase64,
        ticketUrl: safeTicketUrl,
        status: initialStatus,
        renewedApplied: false,
        previousExpiresAt: device.expiresAt,
        newExpiresAt: '',
        expiresAtIso,
        approvedAtIso,
      };
      try {
        await setDoc(doc(db, 'workspaces', uid, 'pixPayments', id), {
          ...recordData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }

      return { id, ...recordData };
    },
    [uid, devices, effectiveMercadoPago, effectiveBranding.appName, user?.email],
  );

  const syncPixPaymentStatus = useCallback(
    async (
      payment: PixPaymentRecord,
    ): Promise<{ status: PixPaymentStatus; renewed: boolean; newExpiresAt: string }> => {
      if (!uid) throw new Error('Sessão encerrada.');
      if (payment.renewedApplied && payment.status === 'approved') {
        return {
          status: 'approved',
          renewed: true,
          newExpiresAt: payment.newExpiresAt,
        };
      }
      if (checkingPixRef.current.has(payment.id)) {
        return {
          status: payment.status,
          renewed: payment.renewedApplied,
          newExpiresAt: payment.newExpiresAt,
        };
      }

      const token = effectiveMercadoPago.accessToken.trim();
      if (!token) {
        throw new Error('Configure o Access Token do Mercado Pago para verificar o pagamento.');
      }

      checkingPixRef.current.add(payment.id);
      try {
        const remote = await fetchMercadoPagoPaymentStatus(token, payment.mpPaymentId);
        const nextStatus = mapMpStatusToLocal(remote.status);
        const approvedAtIso = (remote.dateApproved || payment.approvedAtIso || '').slice(0, 40);

        if (nextStatus === 'approved' && !payment.renewedApplied) {
          const targetDevice = devices.find((d) => d.id === payment.deviceId);
          const today = getTodayIso();
          const currentExpiry = targetDevice?.expiresAt ?? payment.previousExpiresAt;
          const baseDate = currentExpiry && currentExpiry > today ? currentExpiry : today;
          const nextExpiry = addDaysToIso(baseDate, payment.daysToAdd);

          const batch = writeBatch(db);
          batch.update(doc(db, 'workspaces', uid, 'pixPayments', payment.id), {
            status: 'approved',
            renewedApplied: true,
            previousExpiresAt: currentExpiry || '',
            newExpiresAt: nextExpiry,
            approvedAtIso: approvedAtIso || new Date().toISOString().slice(0, 40),
            updatedAt: serverTimestamp(),
          });

          if (targetDevice) {
            batch.update(doc(db, 'workspaces', uid, 'devices', targetDevice.id), {
              expiresAt: nextExpiry,
              status: 'active',
              updatedAt: serverTimestamp(),
            });
            const hash = await computeDeviceLookupHash(
              targetDevice.macAddress,
              targetDevice.deviceKey,
            );
            batch.set(
              doc(db, 'deviceConfigs', hash),
              buildDeviceConfigPayload(
                uid,
                effectiveBranding,
                targetDevice.serverDnsSnapshot,
                targetDevice.playlistUrl,
                'active',
                nextExpiry,
                targetDevice.branchId,
                targetDevice.resellerId,
              ),
            );
          }

          await batch.commit();
          return {
            status: 'approved',
            renewed: true,
            newExpiresAt: nextExpiry,
          };
        }

        if (nextStatus !== payment.status) {
          await updateDoc(doc(db, 'workspaces', uid, 'pixPayments', payment.id), {
            status: nextStatus,
            approvedAtIso,
            updatedAt: serverTimestamp(),
          });
        }

        return {
          status: nextStatus,
          renewed: payment.renewedApplied,
          newExpiresAt: payment.newExpiresAt,
        };
      } finally {
        checkingPixRef.current.delete(payment.id);
      }
    },
    [uid, devices, effectiveMercadoPago.accessToken, effectiveBranding],
  );

  const cancelPixPayment = useCallback(
    async (payment: PixPaymentRecord) => {
      if (!uid) throw new Error('Faça login para cancelar cobranças.');
      if (payment.renewedApplied) {
        throw new Error('Este pagamento já foi confirmado e renovado.');
      }
      const token = effectiveMercadoPago.accessToken.trim();
      if (token && payment.status === 'pending') {
        try {
          await cancelMercadoPagoPayment(token, payment.mpPaymentId);
        } catch {
          // If Mercado Pago already expired/cancelled it, still reflect cancelled locally
        }
      }
      const path = `workspaces/${uid}/pixPayments/${payment.id}`;
      try {
        await updateDoc(doc(db, 'workspaces', uid, 'pixPayments', payment.id), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, effectiveMercadoPago.accessToken],
  );

  const deletePixPayment = useCallback(
    async (paymentId: string) => {
      if (!uid) throw new Error('Faça login para remover cobranças.');
      const path = `workspaces/${uid}/pixPayments/${paymentId}`;
      try {
        await deleteDoc(doc(db, 'workspaces', uid, 'pixPayments', paymentId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid],
  );

  // Automatic polling for pending PIX payments every 12 seconds so renewal triggers instantly on confirmation
  useEffect(() => {
    if (!uid || !emailVerified || isBranchSession || !effectiveMercadoPago.accessToken.trim()) return;
    const pending = pixPayments.filter((p) => p.status === 'pending' && !p.renewedApplied);
    if (pending.length === 0) return;

    let cancelled = false;
    const poll = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      for (const payment of pending.slice(0, 6)) {
        if (cancelled) break;
        try {
          await syncPixPaymentStatus(payment);
        } catch {
          // Ignore transient polling failures so the loop keeps running cleanly
        }
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 12000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [uid, emailVerified, isBranchSession, effectiveMercadoPago.accessToken, pixPayments, syncPixPaymentStatus]);

  // Automatically process client self-service PIX requests (confirm on Mercado Pago + permanently renew device)
  useEffect(() => {
    if (!uid || !emailVerified || isBranchSession || !effectiveMercadoPago.accessToken.trim()) return;
    const pendingReqs = clientPixRequests.filter(
      (r) => !r.processedByAdmin && (r.status === 'pending' || r.status === 'approved'),
    );
    if (pendingReqs.length === 0) return;

    let cancelled = false;
    const processRequests = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      for (const req of pendingReqs.slice(0, 6)) {
        if (cancelled || checkingClientReqRef.current.has(req.id)) continue;
        checkingClientReqRef.current.add(req.id);
        try {
          const remote = await fetchMercadoPagoPaymentStatus(
            effectiveMercadoPago.accessToken.trim(),
            req.mpPaymentId,
          );
          const nextStatus = mapMpStatusToLocal(remote.status);
          if (nextStatus === 'approved') {
            // Find matching device by lookupHash (works for both renewals and retries)
            let matchedDevice: ClientDevice | null = null;
            for (const dev of devices) {
              const h = await computeDeviceLookupHash(dev.macAddress, dev.deviceKey);
              if (h === req.id) {
                matchedDevice = dev;
                break;
              }
            }
            const today = getTodayIso();
            const currentExpiry = matchedDevice?.expiresAt ?? today;
            const baseDate = currentExpiry > today ? currentExpiry : today;
            const nextExpiry = addDaysToIso(baseDate, req.daysToAdd);
            const approvedAtIso = (remote.dateApproved || new Date().toISOString()).slice(0, 40);

            const cleanKey = (req.deviceKey || '')
              .trim()
              .toUpperCase()
              .replace(/[^A-Z0-9-]/g, '')
              .slice(0, SCHEMA_LIMITS.DEVICE_KEY_MAX);
            const canAutoCreate =
              !matchedDevice && Boolean(req.isNewDevice) && cleanKey.length >= 4;
            const newDeviceId = canAutoCreate ? `dev_pix_${req.mpPaymentId}`.slice(0, 120) : '';
            const resolvedClientName = (
              matchedDevice?.clientName ||
              req.clientName?.trim() ||
              `Cliente ${req.macAddress.slice(-5)}`
            ).slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX);

            const globalDns = (effectiveBranding.globalDnsUrl ?? '').trim().replace(/\/+$/, '');
            const globalPlaylistUrl = buildGlobalM3uUrl(
              globalDns,
              effectiveBranding.globalListUser ?? '',
              effectiveBranding.globalListPass ?? '',
              effectiveBranding.globalOutput ?? 'm3u8',
            );

            const batch = writeBatch(db);
            const historyId = `pix_self_${req.mpPaymentId}`.slice(0, 120);
            batch.set(doc(db, 'workspaces', uid, 'pixPayments', historyId), {
              ownerId: uid,
              deviceId: matchedDevice?.id ?? (newDeviceId || req.id),
              clientName: resolvedClientName,
              macAddress: req.macAddress,
              mpPaymentId: req.mpPaymentId,
              planTitle: req.planTitle,
              amountCents: req.amountCents,
              daysToAdd: req.daysToAdd,
              payerEmail: req.payerEmail,
              qrCode: req.qrCode,
              qrCodeBase64: req.qrCodeBase64,
              ticketUrl: req.ticketUrl,
              status: 'approved',
              renewedApplied: true,
              previousExpiresAt: matchedDevice ? currentExpiry : '',
              newExpiresAt: nextExpiry,
              expiresAtIso: req.expiresAtIso,
              approvedAtIso,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });

            if (matchedDevice) {
              batch.update(doc(db, 'workspaces', uid, 'devices', matchedDevice.id), {
                expiresAt: nextExpiry,
                status: 'active',
                updatedAt: serverTimestamp(),
              });
              batch.set(
                doc(db, 'deviceConfigs', req.id),
                buildDeviceConfigPayload(
                  uid,
                  effectiveBranding,
                  matchedDevice.serverDnsSnapshot,
                  matchedDevice.playlistUrl,
                  'active',
                  nextExpiry,
                  matchedDevice.branchId,
                  matchedDevice.resellerId,
                ),
              );
            } else if (canAutoCreate) {
              batch.set(doc(db, 'workspaces', uid, 'devices', newDeviceId), {
                ownerId: uid,
                macAddress: req.macAddress,
                clientName: resolvedClientName,
                deviceKey: cleanKey,
                serverId: '',
                serverDnsSnapshot: globalDns,
                playlistUrl: globalPlaylistUrl,
                status: 'active',
                expiresAt: nextExpiry,
                notes: `Liberado via PIX 1º acesso (#${req.mpPaymentId})`.slice(
                  0,
                  SCHEMA_LIMITS.NOTES_MAX,
                ),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              batch.set(
                doc(db, 'deviceConfigs', req.id),
                buildDeviceConfigPayload(
                  uid,
                  effectiveBranding,
                  globalDns,
                  globalPlaylistUrl,
                  'active',
                  nextExpiry,
                ),
              );
            }

            batch.update(doc(db, 'clientPixRequests', req.id), {
              status: 'approved',
              approvedAtIso,
              processedByAdmin: true,
              updatedAt: serverTimestamp(),
            });

            await batch.commit();
          } else if (nextStatus !== req.status) {
            await updateDoc(doc(db, 'clientPixRequests', req.id), {
              status: nextStatus,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Ignore transient polling errors
        } finally {
          checkingClientReqRef.current.delete(req.id);
        }
      }
    };

    void processRequests();
    const timer = window.setInterval(() => {
      void processRequests();
    }, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    uid,
    emailVerified,
    isBranchSession,
    clientPixRequests,
    devices,
    effectiveMercadoPago.accessToken,
    effectiveBranding,
  ]);

  const createBranch = useCallback(
    async (draft: BranchDraft) => {
      if (!uid) throw new Error('Faça login para cadastrar filiais.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.BRANCH_NAME_MAX);
      if (!name) throw new Error('Informe o nome da filial.');
      const code = draft.code
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, SCHEMA_LIMITS.BRANCH_CODE_MAX);
      if (!code) throw new Error('Informe um código curto para a filial (ex.: SP-01).');
      const maxDevices = Math.max(0, Math.min(100000, Math.trunc(Number(draft.maxDevices) || 0)));
      const status: BranchStatus = draft.status === 'paused' ? 'paused' : 'active';
      const accessEmail = (draft.accessEmail ?? '').trim().toLowerCase().slice(0, SCHEMA_LIMITS.ACCESS_EMAIL_MAX);
      const accessPassword = draft.accessPassword ?? '';
      const accessEnabled = draft.accessEnabled !== false;
      const canAddDevices = draft.canAddDevices !== false;
      const canToggleDevices = draft.canToggleDevices !== false;

      if (accessEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accessEmail)) {
        throw new Error('Informe um e-mail de acesso válido para a filial.');
      }
      if (accessEmail && accessPassword.length < 6) {
        throw new Error('Defina uma senha com pelo menos 6 caracteres para o login da filial.');
      }

      let accessUid = '';
      if (accessEmail && accessPassword) {
        try {
          const created = await createBranchAuthAccount(accessEmail, accessPassword);
          accessUid = created.uid;
        } catch (err) {
          throw new Error(formatAuthError(err));
        }
      }

      const id = generateDocId('br');
      const path = `workspaces/${uid}/branches/${id}`;
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'workspaces', uid, 'branches', id), {
          ownerId: uid,
          name,
          code,
          managerName: draft.managerName.trim().slice(0, SCHEMA_LIMITS.MANAGER_NAME_MAX),
          city: draft.city.trim().slice(0, SCHEMA_LIMITS.CITY_MAX),
          state: draft.state.trim().slice(0, SCHEMA_LIMITS.STATE_MAX),
          status,
          maxDevices,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          accessEmail,
          accessUid,
          accessEnabled,
          canAddDevices,
          canToggleDevices,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (accessUid) {
          batch.set(doc(db, 'branchMembers', accessUid), {
            ownerId: uid,
            branchId: id,
            email: accessEmail,
            role: 'branch',
            active: status === 'active' && accessEnabled,
            canAddDevices,
            canToggleDevices,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid],
  );

  const updateBranch = useCallback(
    async (branchId: string, draft: BranchDraft) => {
      if (!uid) throw new Error('Faça login para editar filiais.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.BRANCH_NAME_MAX);
      if (!name) throw new Error('Informe o nome da filial.');
      const code = draft.code
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, SCHEMA_LIMITS.BRANCH_CODE_MAX);
      if (!code) throw new Error('Informe um código curto válido.');
      const maxDevices = Math.max(0, Math.min(100000, Math.trunc(Number(draft.maxDevices) || 0)));
      const status: BranchStatus = draft.status === 'paused' ? 'paused' : 'active';
      const existingBranch = branches.find((b) => b.id === branchId);
      const prevUid = (existingBranch?.accessUid ?? '').trim();
      const accessEmail = (draft.accessEmail ?? existingBranch?.accessEmail ?? '')
        .trim()
        .toLowerCase()
        .slice(0, SCHEMA_LIMITS.ACCESS_EMAIL_MAX);
      const accessPassword = draft.accessPassword ?? '';
      const accessEnabled = draft.accessEnabled ?? existingBranch?.accessEnabled ?? true;
      const canAddDevices = draft.canAddDevices ?? existingBranch?.canAddDevices ?? true;
      const canToggleDevices = draft.canToggleDevices ?? existingBranch?.canToggleDevices ?? true;

      if (accessEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accessEmail)) {
        throw new Error('Informe um e-mail de acesso válido para a filial.');
      }

      let accessUid = prevUid;
      let createdNewUid = false;
      const needsNewAccount = Boolean(
        accessEmail &&
          ((!prevUid && accessPassword) ||
            (prevUid && accessEmail !== (existingBranch?.accessEmail ?? '').toLowerCase() && accessPassword)),
      );
      if (!prevUid && accessEmail && accessPassword.length < 6) {
        throw new Error('Defina uma senha com pelo menos 6 caracteres para criar o login da filial.');
      }
      if (needsNewAccount) {
        if (accessPassword.length < 6) {
          throw new Error('A senha deve ter pelo menos 6 caracteres.');
        }
        try {
          const created = await createBranchAuthAccount(accessEmail, accessPassword);
          accessUid = created.uid;
          createdNewUid = true;
        } catch (err) {
          throw new Error(formatAuthError(err));
        }
      }

      const path = `workspaces/${uid}/branches/${branchId}`;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'branches', branchId), {
          name,
          code,
          managerName: draft.managerName.trim().slice(0, SCHEMA_LIMITS.MANAGER_NAME_MAX),
          city: draft.city.trim().slice(0, SCHEMA_LIMITS.CITY_MAX),
          state: draft.state.trim().slice(0, SCHEMA_LIMITS.STATE_MAX),
          status,
          maxDevices,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          accessEmail,
          accessUid,
          accessEnabled,
          canAddDevices,
          canToggleDevices,
          updatedAt: serverTimestamp(),
        });

        const memberActive = status === 'active' && accessEnabled;
        if (createdNewUid && accessUid) {
          batch.set(doc(db, 'branchMembers', accessUid), {
            ownerId: uid,
            branchId,
            email: accessEmail,
            role: 'branch',
            active: memberActive,
            canAddDevices,
            canToggleDevices,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (prevUid && prevUid !== accessUid) {
            batch.delete(doc(db, 'branchMembers', prevUid));
          }
        } else if (accessUid && accessEmail) {
          const memberRef = doc(db, 'branchMembers', accessUid);
          const memberSnap = await getDoc(memberRef);
          if (memberSnap.exists()) {
            batch.update(memberRef, {
              email: accessEmail,
              active: memberActive,
              canAddDevices,
              canToggleDevices,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(memberRef, {
              ownerId: uid,
              branchId,
              email: accessEmail,
              role: 'branch',
              active: memberActive,
              canAddDevices,
              canToggleDevices,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, branches],
  );

  const deleteBranch = useCallback(
    async (branchId: string) => {
      if (!uid) throw new Error('Faça login para excluir filiais.');
      const path = `workspaces/${uid}/branches/${branchId}`;
      const target = branches.find((b) => b.id === branchId);
      try {
        const batch = writeBatch(db);
        for (const device of devices.filter((d) => d.branchId === branchId)) {
          batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
            branchId: '',
            updatedAt: serverTimestamp(),
          });
        }
        if (target?.accessUid) {
          batch.delete(doc(db, 'branchMembers', target.accessUid));
        }
        batch.delete(doc(db, 'workspaces', uid, 'branches', branchId));
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid, devices, branches],
  );

  const sendBranchAccessReset = useCallback(async (email: string) => {
    const clean = email.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      throw new Error('E-mail de acesso inválido.');
    }
    await sendAdminPasswordReset(clean);
  }, []);

  const commitPolicyWithRules = useCallback(
    (batch: ReturnType<typeof writeBatch>, nextRules: IpRuleRecord[]) => {
      if (!uid) return;
      const policy = compilePublicSecurityPolicy(uid, nextRules);
      batch.set(doc(db, 'publicSecurityPolicies', uid), {
        ...policy,
        updatedAt: serverTimestamp(),
      });
    },
    [uid],
  );

  const createIpRule = useCallback(
    async (draft: IpRuleDraft) => {
      if (!uid) throw new Error('Faça login para criar regras de bloqueio.');
      const label = draft.label.trim().slice(0, SCHEMA_LIMITS.IP_RULE_LABEL_MAX);
      if (!label) throw new Error('Informe um nome para a regra.');
      const value = normalizeIpRuleValue(draft.type, draft.value);
      if (!isValidIpRuleValue(draft.type, value)) {
        throw new Error(
          draft.type === 'ip'
            ? 'IP inválido. Use IPv4 (ex.: 177.25.10.2) ou IPv6.'
            : draft.type === 'cidr'
              ? 'Faixa CIDR inválida (ex.: 177.25.0.0/16).'
              : draft.type === 'country'
                ? 'Informe o código ISO de 2 letras do país (ex.: BR, US, PT).'
                : 'Informe uma região/estado válida (ex.: SP, RJ, Bahia).',
        );
      }
      const id = generateDocId('rule');
      const path = `workspaces/${uid}/ipRules/${id}`;
      const ruleFields = {
        ownerId: uid,
        label,
        type: draft.type,
        value,
        action: draft.action === 'allow' ? ('allow' as const) : ('block' as const),
        enabled: Boolean(draft.enabled),
        notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
      };
      const newRule: IpRuleRecord = { id, ...ruleFields };
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'workspaces', uid, 'ipRules', id), {
          ...ruleFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        commitPolicyWithRules(batch, [...ipRules, newRule]);
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid, ipRules, commitPolicyWithRules],
  );

  const toggleIpRule = useCallback(
    async (rule: IpRuleRecord) => {
      if (!uid) throw new Error('Faça login para atualizar regras.');
      const path = `workspaces/${uid}/ipRules/${rule.id}`;
      const nextEnabled = !rule.enabled;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'ipRules', rule.id), {
          enabled: nextEnabled,
          updatedAt: serverTimestamp(),
        });
        commitPolicyWithRules(
          batch,
          ipRules.map((r) => (r.id === rule.id ? { ...r, enabled: nextEnabled } : r)),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, ipRules, commitPolicyWithRules],
  );

  const deleteIpRule = useCallback(
    async (ruleId: string) => {
      if (!uid) throw new Error('Faça login para excluir regras.');
      const path = `workspaces/${uid}/ipRules/${ruleId}`;
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'workspaces', uid, 'ipRules', ruleId));
        commitPolicyWithRules(
          batch,
          ipRules.filter((r) => r.id !== ruleId),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid, ipRules, commitPolicyWithRules],
  );

  const deleteAccessLog = useCallback(
    async (logId: string) => {
      if (!uid) throw new Error('Faça login para remover registros de acesso.');
      const path = `deviceAccessLogs/${logId}`;
      try {
        await deleteDoc(doc(db, 'deviceAccessLogs', logId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid],
  );

  const createResellerPlan = useCallback(
    async (draft: ResellerPlanDraft) => {
      if (!uid) throw new Error('Faça login para criar planos de revenda.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.RESELLER_PLAN_NAME_MAX);
      if (!name) throw new Error('Informe o nome do plano de revenda.');
      const credits = Math.max(0, Math.min(1000000, Math.trunc(Number(draft.credits) || 0)));
      const priceCents = Math.max(0, Math.min(100000000, Math.trunc(Number(draft.priceCents) || 0)));
      const durationDays = Math.max(1, Math.min(3650, Math.trunc(Number(draft.durationDays) || 30)));
      const maxDevices = Math.max(0, Math.min(1000000, Math.trunc(Number(draft.maxDevices) || 0)));
      const status: ResellerStatus = draft.status === 'paused' ? 'paused' : 'active';
      const id = generateDocId('rplan');
      const path = `workspaces/${uid}/resellerPlans/${id}`;
      try {
        await setDoc(doc(db, 'workspaces', uid, 'resellerPlans', id), {
          ownerId: uid,
          name,
          credits,
          priceCents,
          durationDays,
          maxDevices,
          status,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid],
  );

  const updateResellerPlan = useCallback(
    async (planId: string, draft: ResellerPlanDraft) => {
      if (!uid) throw new Error('Faça login para editar planos de revenda.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.RESELLER_PLAN_NAME_MAX);
      if (!name) throw new Error('Informe o nome do plano de revenda.');
      const credits = Math.max(0, Math.min(1000000, Math.trunc(Number(draft.credits) || 0)));
      const priceCents = Math.max(0, Math.min(100000000, Math.trunc(Number(draft.priceCents) || 0)));
      const durationDays = Math.max(1, Math.min(3650, Math.trunc(Number(draft.durationDays) || 30)));
      const maxDevices = Math.max(0, Math.min(1000000, Math.trunc(Number(draft.maxDevices) || 0)));
      const status: ResellerStatus = draft.status === 'paused' ? 'paused' : 'active';
      const path = `workspaces/${uid}/resellerPlans/${planId}`;
      try {
        await updateDoc(doc(db, 'workspaces', uid, 'resellerPlans', planId), {
          name,
          credits,
          priceCents,
          durationDays,
          maxDevices,
          status,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid],
  );

  const deleteResellerPlan = useCallback(
    async (planId: string) => {
      if (!uid) throw new Error('Faça login para remover planos de revenda.');
      const path = `workspaces/${uid}/resellerPlans/${planId}`;
      try {
        await deleteDoc(doc(db, 'workspaces', uid, 'resellerPlans', planId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid],
  );

  const createReseller = useCallback(
    async (draft: ResellerDraft) => {
      if (!uid) throw new Error('Faça login para cadastrar revendedores.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.RESELLER_NAME_MAX);
      if (!name) throw new Error('Informe o nome do revendedor.');
      const plan = resellerPlans.find((p) => p.id === draft.planId);
      const planId = plan ? plan.id : '';
      const planNameSnapshot = plan ? plan.name.slice(0, SCHEMA_LIMITS.RESELLER_PLAN_NAME_MAX) : '';
      const creditsBalance = Math.max(
        0,
        Math.min(10000000, Math.trunc(Number(draft.creditsBalance) || 0)),
      );
      const status: ResellerStatus = draft.status === 'paused' ? 'paused' : 'active';
      const rawExp = (draft.expiresAt ?? '').trim();
      const expiresAt = SCHEMA_PATTERNS.DATE_ISO.test(rawExp) ? rawExp : '';

      const rawAccessUser = (draft.accessUsername ?? '').trim();
      const accessUsername = rawAccessUser
        ? normalizeResellerUsername(rawAccessUser).slice(0, SCHEMA_LIMITS.RESELLER_USERNAME_MAX)
        : '';
      const accessPassword = draft.accessPassword ?? '';
      const accessEnabled = draft.accessEnabled !== false;
      const accessEmail = accessUsername
        ? resolveResellerAuthEmail(accessUsername).slice(0, SCHEMA_LIMITS.ACCESS_EMAIL_MAX)
        : '';

      if (accessUsername && accessUsername.length < 3) {
        throw new Error('O usuário de acesso deve ter pelo menos 3 caracteres.');
      }
      if (accessUsername && accessPassword.length < 6) {
        throw new Error('Defina uma senha com pelo menos 6 caracteres para o revendedor.');
      }

      let accessUid = '';
      if (accessUsername && accessPassword) {
        try {
          const created = await createResellerAuthAccount(accessUsername, accessPassword);
          accessUid = created.uid;
        } catch (err) {
          throw new Error(formatAuthError(err));
        }
      }

      const id = generateDocId('res');
      const path = `workspaces/${uid}/resellers/${id}`;
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'workspaces', uid, 'resellers', id), {
          ownerId: uid,
          name,
          contact: draft.contact.trim().slice(0, SCHEMA_LIMITS.RESELLER_CONTACT_MAX),
          email: draft.email.trim().toLowerCase().slice(0, SCHEMA_LIMITS.ACCESS_EMAIL_MAX),
          planId,
          planNameSnapshot,
          creditsBalance,
          creditsUsed: 0,
          creditsDeletedLost: 0,
          accessUsername,
          accessEmail,
          accessUid,
          accessEnabled,
          status,
          expiresAt,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (accessUid) {
          batch.set(doc(db, 'resellerMembers', accessUid), {
            ownerId: uid,
            resellerId: id,
            username: accessUsername,
            email: accessEmail,
            role: 'reseller',
            active: status === 'active' && accessEnabled,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid, resellerPlans],
  );

  const updateReseller = useCallback(
    async (resellerId: string, draft: ResellerDraft) => {
      if (!uid) throw new Error('Faça login para editar revendedores.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.RESELLER_NAME_MAX);
      if (!name) throw new Error('Informe o nome do revendedor.');
      const plan = resellerPlans.find((p) => p.id === draft.planId);
      const planId = plan ? plan.id : '';
      const planNameSnapshot = plan ? plan.name.slice(0, SCHEMA_LIMITS.RESELLER_PLAN_NAME_MAX) : '';
      const creditsBalance = Math.max(
        0,
        Math.min(10000000, Math.trunc(Number(draft.creditsBalance) || 0)),
      );
      const status: ResellerStatus = draft.status === 'paused' ? 'paused' : 'active';
      const rawExp = (draft.expiresAt ?? '').trim();
      const expiresAt = SCHEMA_PATTERNS.DATE_ISO.test(rawExp) ? rawExp : '';

      const existing = resellers.find((r) => r.id === resellerId);
      const prevUid = (existing?.accessUid ?? '').trim();
      const prevUser = (existing?.accessUsername ?? '').trim();
      const rawAccessUser = (draft.accessUsername ?? prevUser).trim();
      const accessUsername = rawAccessUser
        ? normalizeResellerUsername(rawAccessUser).slice(0, SCHEMA_LIMITS.RESELLER_USERNAME_MAX)
        : '';
      const accessPassword = draft.accessPassword ?? '';
      const accessEnabled = draft.accessEnabled ?? existing?.accessEnabled ?? true;
      const accessEmail = accessUsername
        ? resolveResellerAuthEmail(accessUsername).slice(0, SCHEMA_LIMITS.ACCESS_EMAIL_MAX)
        : '';

      if (accessUsername && accessUsername.length < 3) {
        throw new Error('O usuário de acesso deve ter pelo menos 3 caracteres.');
      }

      let accessUid = prevUid;
      let createdNewUid = false;
      const needsNewAccount = Boolean(
        accessUsername &&
          ((!prevUid && accessPassword) ||
            (prevUid && accessUsername !== prevUser && accessPassword)),
      );
      if (!prevUid && accessUsername && accessPassword.length < 6) {
        throw new Error('Defina uma senha com pelo menos 6 caracteres para criar o login.');
      }
      if (needsNewAccount) {
        if (accessPassword.length < 6) {
          throw new Error('A senha deve ter pelo menos 6 caracteres.');
        }
        try {
          const created = await createResellerAuthAccount(accessUsername, accessPassword);
          accessUid = created.uid;
          createdNewUid = true;
        } catch (err) {
          throw new Error(formatAuthError(err));
        }
      }

      const path = `workspaces/${uid}/resellers/${resellerId}`;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'resellers', resellerId), {
          name,
          contact: draft.contact.trim().slice(0, SCHEMA_LIMITS.RESELLER_CONTACT_MAX),
          email: draft.email.trim().toLowerCase().slice(0, SCHEMA_LIMITS.ACCESS_EMAIL_MAX),
          planId,
          planNameSnapshot,
          creditsBalance,
          accessUsername,
          accessEmail,
          accessUid,
          accessEnabled,
          status,
          expiresAt,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });

        const memberActive = status === 'active' && accessEnabled;
        if (createdNewUid && accessUid) {
          batch.set(doc(db, 'resellerMembers', accessUid), {
            ownerId: uid,
            resellerId,
            username: accessUsername,
            email: accessEmail,
            role: 'reseller',
            active: memberActive,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (prevUid && prevUid !== accessUid) {
            batch.delete(doc(db, 'resellerMembers', prevUid));
          }
        } else if (accessUid && accessUsername) {
          const memberRef = doc(db, 'resellerMembers', accessUid);
          const memberSnap = await getDoc(memberRef);
          if (memberSnap.exists()) {
            batch.update(memberRef, {
              username: accessUsername,
              email: accessEmail,
              active: memberActive,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(memberRef, {
              ownerId: uid,
              resellerId,
              username: accessUsername,
              email: accessEmail,
              role: 'reseller',
              active: memberActive,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, resellerPlans, resellers],
  );

  const adjustResellerCredits = useCallback(
    async (reseller: ResellerRecord, delta: number) => {
      if (!uid) throw new Error('Faça login para ajustar créditos.');
      const next = Math.max(0, Math.min(10000000, Math.trunc(reseller.creditsBalance + delta)));
      const path = `workspaces/${uid}/resellers/${reseller.id}`;
      try {
        await updateDoc(doc(db, 'workspaces', uid, 'resellers', reseller.id), {
          creditsBalance: next,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid],
  );

  const deleteReseller = useCallback(
    async (resellerId: string) => {
      if (!uid) throw new Error('Faça login para remover revendedores.');
      const path = `workspaces/${uid}/resellers/${resellerId}`;
      const target = resellers.find((r) => r.id === resellerId);
      try {
        const batch = writeBatch(db);
        if (target?.accessUid) {
          batch.delete(doc(db, 'resellerMembers', target.accessUid));
        }
        batch.delete(doc(db, 'workspaces', uid, 'resellers', resellerId));
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid, resellers],
  );

  const saveEnterpriseSettings = useCallback(
    async (draft: EnterpriseSettingsDraft) => {
      if (!uid) throw new Error('Faça login para salvar as configurações empresariais.');
      const backupDnsUrls = draft.backupDnsUrls.trim().slice(0, SCHEMA_LIMITS.BACKUP_DNS_URLS_MAX);
      for (const line of backupDnsUrls.split(/[\r\n,;]+/)) {
        const clean = line.trim();
        if (clean && !isValidHttpUrl(clean)) {
          throw new Error(`DNS reserva inválido: "${clean}". Use http:// ou https://.`);
        }
      }
      const supportQrUrl = draft.supportQrUrl.trim();
      const termsUrl = draft.termsUrl.trim();
      const privacyUrl = draft.privacyUrl.trim();
      const officialSiteUrl = draft.officialSiteUrl.trim();
      if (!isValidOptionalHttpUrl(supportQrUrl, SCHEMA_LIMITS.LEGAL_URL_MAX)) {
        throw new Error('A URL do QR Code de suporte deve começar com http:// ou https://.');
      }
      if (!isValidOptionalHttpUrl(termsUrl, SCHEMA_LIMITS.LEGAL_URL_MAX)) {
        throw new Error('A URL dos Termos de Uso deve começar com http:// ou https://.');
      }
      if (!isValidOptionalHttpUrl(privacyUrl, SCHEMA_LIMITS.LEGAL_URL_MAX)) {
        throw new Error('A URL da Política de Privacidade deve começar com http:// ou https://.');
      }
      if (!isValidOptionalHttpUrl(officialSiteUrl, SCHEMA_LIMITS.LEGAL_URL_MAX)) {
        throw new Error('A URL do site oficial deve começar com http:// ou https://.');
      }

      const payload = {
        backupDnsUrls,
        maxConcurrentScreens: Math.max(1, Math.min(10, Math.trunc(draft.maxConcurrentScreens || 1))),
        expiryReminderDays: Math.max(0, Math.min(30, Math.trunc(draft.expiryReminderDays ?? 5))),
        supportQrUrl,
        termsUrl,
        privacyUrl,
        officialSiteUrl,
        streamProxyEnabled: Boolean(draft.streamProxyEnabled),
        streamTokenTtlMinutes: Math.max(10, Math.min(720, Math.trunc(draft.streamTokenTtlMinutes || 120))),
        parentalControlEnabled: Boolean(draft.parentalControlEnabled),
        updatedAt: serverTimestamp(),
      };

      const path = `workspaces/${uid}`;
      const ref = doc(db, 'workspaces', uid);
      try {
        const existing = await getDoc(ref);
        const mergedBranding: WorkspaceBranding = {
          ...effectiveBranding,
          backupDnsUrls: payload.backupDnsUrls,
          maxConcurrentScreens: payload.maxConcurrentScreens,
          expiryReminderDays: payload.expiryReminderDays,
          supportQrUrl: payload.supportQrUrl,
          termsUrl: payload.termsUrl,
          privacyUrl: payload.privacyUrl,
          officialSiteUrl: payload.officialSiteUrl,
          streamProxyEnabled: payload.streamProxyEnabled,
          streamTokenTtlMinutes: payload.streamTokenTtlMinutes,
          parentalControlEnabled: payload.parentalControlEnabled,
        };
        const batch = writeBatch(db);
        if (existing.exists()) {
          batch.update(ref, payload);
        } else {
          batch.set(ref, {
            ownerId: uid,
            appName: mergedBranding.appName,
            tagline: mergedBranding.tagline,
            logoUrl: mergedBranding.logoUrl,
            backdropUrl: mergedBranding.backdropUrl,
            accentColor: mergedBranding.accentColor,
            supportContact: mergedBranding.supportContact,
            disclaimerText: mergedBranding.disclaimerText,
            layoutTheme: normalizeLayoutTheme(mergedBranding.layoutTheme),
            announcementTitle: mergedBranding.announcementTitle ?? '',
            announcementBody: mergedBranding.announcementBody ?? '',
            announcementActive: Boolean(mergedBranding.announcementActive),
            ...payload,
            createdAt: serverTimestamp(),
          });
        }
        for (const device of devices.slice(0, 200)) {
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              mergedBranding,
              device.serverDnsSnapshot,
              device.playlistUrl,
              device.status,
              device.expiresAt,
              device.branchId,
              device.resellerId,
            ),
          );
        }
        await batch.commit();
        setBranding(mergedBranding);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const sendBroadcastNotice = useCallback(
    async (draft: BroadcastNoticeDraft) => {
      if (!uid) throw new Error('Faça login para publicar comunicados.');
      const title = draft.title.trim().slice(0, SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX);
      const body = draft.body.trim().slice(0, SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX);
      if (!title || !body) {
        throw new Error('Preencha o título e a mensagem do comunicado.');
      }
      const id = generateDocId('bc');
      const path = `workspaces/${uid}/broadcasts/${id}`;
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'workspaces', uid, 'broadcasts', id), {
          ownerId: uid,
          title,
          body,
          category: draft.category,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        let mergedBranding: WorkspaceBranding | null = null;
        if (draft.pushToBanner) {
          mergedBranding = {
            ...effectiveBranding,
            announcementTitle: title,
            announcementBody: body,
            announcementActive: true,
          };
          const wsRef = doc(db, 'workspaces', uid);
          const wsSnap = await getDoc(wsRef);
          if (wsSnap.exists()) {
            batch.update(wsRef, {
              announcementTitle: title,
              announcementBody: body,
              announcementActive: true,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(wsRef, {
              ownerId: uid,
              ...DEFAULT_BRANDING,
              announcementTitle: title,
              announcementBody: body,
              announcementActive: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const device of devices.slice(0, 150)) {
            const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
            batch.set(
              doc(db, 'deviceConfigs', hash),
              buildDeviceConfigPayload(
                uid,
                mergedBranding,
                device.serverDnsSnapshot,
                device.playlistUrl,
                device.status,
                device.expiresAt,
                device.branchId,
                device.resellerId,
              ),
            );
          }
        }
        await batch.commit();
        if (mergedBranding) setBranding(mergedBranding);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const toggleBroadcastActive = useCallback(
    async (id: string, active: boolean) => {
      if (!uid) return;
      const path = `workspaces/${uid}/broadcasts/${id}`;
      try {
        await updateDoc(doc(db, 'workspaces', uid, 'broadcasts', id), {
          active: Boolean(active),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid],
  );

  const deleteBroadcastNotice = useCallback(
    async (id: string) => {
      if (!uid) return;
      const path = `workspaces/${uid}/broadcasts/${id}`;
      try {
        await deleteDoc(doc(db, 'workspaces', uid, 'broadcasts', id));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid],
  );

  const deletePlaybackErrorLog = useCallback(
    async (id: string) => {
      if (!uid) return;
      const path = `playbackErrorLogs/${id}`;
      try {
        await deleteDoc(doc(db, 'playbackErrorLogs', id));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid],
  );

  const clearPlaybackErrorLogs = useCallback(async () => {
    if (!uid || playbackErrorLogs.length === 0) return;
    try {
      const batch = writeBatch(db);
      for (const item of playbackErrorLogs.slice(0, 120)) {
        batch.delete(doc(db, 'playbackErrorLogs', item.id));
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'playbackErrorLogs');
    }
  }, [uid, playbackErrorLogs]);

  return {
    authReady,
    user,
    emailVerified,
    branchMember,
    resellerMember,
    branchRoleLoading,
    loadingData,
    branding: effectiveBranding,
    servers,
    devices,
    playlists,
    branches,
    ipRules,
    accessLogs,
    resellerPlans,
    resellers,
    broadcasts,
    playbackErrorLogs,
    mercadoPagoConfig: effectiveMercadoPago,
    pixPayments,
    presenceMap,
    loadingPresence,
    refreshPresence,
    saveBranding,
    saveGlobalPlaylist,
    saveAppUpdate,
    saveEnterpriseSettings,
    sendBroadcastNotice,
    toggleBroadcastActive,
    deleteBroadcastNotice,
    deletePlaybackErrorLog,
    clearPlaybackErrorLogs,
    saveMercadoPagoConfig,
    generatePixForDevice,
    syncPixPaymentStatus,
    cancelPixPayment,
    deletePixPayment,
    createServer,
    updateServer,
    deleteServer,
    createDevice,
    updateDevice,
    renewDevice,
    toggleDeviceStatus,
    deleteDevice,
    createPlaylist,
    updatePlaylist,
    deletePlaylist,
    createBranch,
    updateBranch,
    deleteBranch,
    sendBranchAccessReset,
    createIpRule,
    toggleIpRule,
    deleteIpRule,
    deleteAccessLog,
    createResellerPlan,
    updateResellerPlan,
    deleteResellerPlan,
    createReseller,
    updateReseller,
    adjustResellerCredits,
    deleteReseller,
  };
}
