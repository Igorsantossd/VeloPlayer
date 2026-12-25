import type { Timestamp } from 'firebase/firestore';

export type AccentKey = 'amber' | 'emerald' | 'sky' | 'rose' | 'teal' | 'slate';
export type ServerStatus = 'active' | 'maintenance';
export type DeviceStatus = 'active' | 'suspended';
export type PlaylistOutput = 'm3u8' | 'ts';
export type NavSection =
  | 'player'
  | 'overview'
  | 'devices'
  | 'branches'
  | 'resellers'
  | 'security'
  | 'pix'
  | 'servers'
  | 'playlists'
  | 'branding'
  | 'enterprise'
  | 'updates';

export type LayoutTheme = 'hub' | 'classic' | 'compact';

export interface WorkspaceBranding {
  ownerId: string;
  appName: string;
  tagline: string;
  logoUrl: string;
  backdropUrl: string;
  firstAccessBackdropUrl?: string;
  accentColor: AccentKey;
  supportContact: string;
  disclaimerText: string;
  globalDnsUrl?: string;
  globalListUser?: string;
  globalListPass?: string;
  globalOutput?: PlaylistOutput;
  epgUrl?: string;
  layoutTheme?: LayoutTheme;
  announcementTitle?: string;
  announcementBody?: string;
  announcementActive?: boolean;
  latestVersionCode?: number;
  latestVersionName?: string;
  apkDownloadUrl?: string;
  updateNotes?: string;
  updateMandatory?: boolean;
  updateActive?: boolean;
  pixEnabled?: boolean;
  pixPlanTitle?: string;
  pixMonthlyPriceCents?: number;
  pixMonthlyDays?: number;
  pixApiBaseUrl?: string;
  christianThemeEnabled?: boolean;
  backupDnsUrls?: string;
  maxConcurrentScreens?: number;
  expiryReminderDays?: number;
  supportQrUrl?: string;
  termsUrl?: string;
  privacyUrl?: string;
  officialSiteUrl?: string;
  streamProxyEnabled?: boolean;
  streamTokenTtlMinutes?: number;
  parentalControlEnabled?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ServerProfile {
  id: string;
  ownerId: string;
  name: string;
  dnsUrl: string;
  notes: string;
  status: ServerStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ClientDevice {
  id: string;
  ownerId: string;
  macAddress: string;
  clientName: string;
  deviceKey: string;
  serverId: string;
  serverDnsSnapshot: string;
  branchId?: string;
  resellerId?: string;
  playlistUrl: string;
  status: DeviceStatus;
  expiresAt: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SavedPlaylist {
  id: string;
  ownerId: string;
  name: string;
  url: string;
  description: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DeviceConfigRecord {
  ownerId: string;
  appName: string;
  tagline: string;
  logoUrl: string;
  backdropUrl: string;
  firstAccessBackdropUrl?: string;
  accentColor: AccentKey;
  supportContact: string;
  disclaimerText: string;
  serverDns: string;
  branchId?: string;
  resellerId?: string;
  playlistUrl: string;
  epgUrl?: string;
  status: DeviceStatus;
  expiresAt: string;
  layoutTheme?: LayoutTheme;
  announcementTitle?: string;
  announcementBody?: string;
  announcementActive?: boolean;
  latestVersionCode?: number;
  latestVersionName?: string;
  apkDownloadUrl?: string;
  updateNotes?: string;
  updateMandatory?: boolean;
  updateActive?: boolean;
  pixEnabled?: boolean;
  pixPlanTitle?: string;
  pixMonthlyPriceCents?: number;
  pixMonthlyDays?: number;
  pixApiBaseUrl?: string;
  christianThemeEnabled?: boolean;
  backupDnsUrls?: string;
  maxConcurrentScreens?: number;
  expiryReminderDays?: number;
  supportQrUrl?: string;
  termsUrl?: string;
  privacyUrl?: string;
  officialSiteUrl?: string;
  streamProxyEnabled?: boolean;
  streamTokenTtlMinutes?: number;
  parentalControlEnabled?: boolean;
  updatedAt?: Timestamp;
}

export interface DevicePresenceRecord {
  lastSeenAtMs: number;
  sessionStartedAtMs: number;
  sessionMinutes: number;
  activeChannel: string;
  appMode: 'player' | 'web';
}

export type PixPaymentStatus = 'pending' | 'approved' | 'cancelled' | 'expired' | 'rejected';

export interface MercadoPagoConfig {
  ownerId: string;
  enabled: boolean;
  accessToken: string;
  publicKey: string;
  webhookSecret: string;
  planTitle: string;
  monthlyPriceCents: number;
  monthlyDays: number;
  payerEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PixPaymentRecord {
  id: string;
  ownerId: string;
  deviceId: string;
  clientName: string;
  macAddress: string;
  mpPaymentId: string;
  planTitle: string;
  amountCents: number;
  daysToAdd: number;
  payerEmail: string;
  qrCode: string;
  qrCodeBase64: string;
  ticketUrl: string;
  status: PixPaymentStatus;
  renewedApplied: boolean;
  previousExpiresAt: string;
  newExpiresAt: string;
  expiresAtIso: string;
  approvedAtIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ClientPixRequestRecord {
  id: string;
  ownerId: string;
  macAddress: string;
  deviceKey?: string;
  clientName?: string;
  isNewDevice?: boolean;
  mpPaymentId: string;
  planTitle: string;
  amountCents: number;
  daysToAdd: number;
  payerEmail: string;
  qrCode: string;
  qrCodeBase64: string;
  ticketUrl: string;
  status: PixPaymentStatus;
  expiresAtIso: string;
  approvedAtIso: string;
  processedByAdmin: boolean;
  updatedAt?: Timestamp;
}

export interface PublicPixOffer {
  ownerId: string;
  appName: string;
  accentColor: AccentKey;
  supportContact: string;
  pixEnabled: boolean;
  pixPlanTitle: string;
  pixMonthlyPriceCents: number;
  pixMonthlyDays: number;
  pixApiBaseUrl: string;
  firstAccessBackdropUrl?: string;
  christianThemeEnabled?: boolean;
  updatedAt?: Timestamp;
}

export type BranchStatus = 'active' | 'paused';

export interface BranchRecord {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  managerName: string;
  city: string;
  state: string;
  status: BranchStatus;
  maxDevices: number;
  notes: string;
  accessEmail?: string;
  accessUid?: string;
  accessEnabled?: boolean;
  canAddDevices?: boolean;
  canToggleDevices?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BranchMemberRecord {
  uid: string;
  ownerId: string;
  branchId: string;
  email: string;
  role: 'branch';
  active: boolean;
  canAddDevices: boolean;
  canToggleDevices: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type IpRuleType = 'ip' | 'cidr' | 'country' | 'region';
export type IpRuleAction = 'block' | 'allow';

export interface IpRuleRecord {
  id: string;
  ownerId: string;
  label: string;
  type: IpRuleType;
  value: string;
  action: IpRuleAction;
  enabled: boolean;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PublicSecurityPolicy {
  ownerId: string;
  blockedIps: string[];
  blockedCidrs: string[];
  blockedCountries: string[];
  blockedRegions: string[];
  allowedIps: string[];
  updatedAt?: Timestamp;
}

export interface DeviceAccessLogRecord {
  id: string;
  ownerId: string;
  macAddress: string;
  deviceKeyPrefix: string;
  ip: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  isp: string;
  action: 'allowed' | 'blocked';
  blockReason: string;
  appVersion: string;
  platform: 'android' | 'web';
  createdAt?: Timestamp;
}

export type ResellerStatus = 'active' | 'paused';

export interface ResellerPlanRecord {
  id: string;
  ownerId: string;
  name: string;
  credits: number;
  priceCents: number;
  durationDays: number;
  maxDevices: number;
  status: ResellerStatus;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ResellerRecord {
  id: string;
  ownerId: string;
  name: string;
  contact: string;
  email: string;
  planId: string;
  planNameSnapshot: string;
  creditsBalance: number;
  creditsUsed?: number;
  creditsDeletedLost?: number;
  status: ResellerStatus;
  expiresAt: string;
  notes: string;
  accessUsername?: string;
  accessEmail?: string;
  accessUid?: string;
  accessEnabled?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ResellerMemberRecord {
  uid: string;
  ownerId: string;
  resellerId: string;
  username: string;
  email: string;
  role: 'reseller';
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type BroadcastCategory = 'notice' | 'maintenance' | 'news' | 'billing';

export interface BroadcastNoticeRecord {
  id: string;
  ownerId: string;
  title: string;
  body: string;
  category: BroadcastCategory;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  createdAtMs?: number;
}

export interface ViewerProfileRecord {
  id: string;
  name: string;
  avatarColor: AccentKey;
  isKids: boolean;
  pinProtected: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DeviceSettingsRecord {
  ownerId: string;
  parentalPinHash: string;
  updatedAt?: Timestamp;
}

export interface WatchProgressRecord {
  id: string;
  itemKey: string;
  title: string;
  url: string;
  group: string;
  logo: string;
  section: MediaSection;
  positionSec: number;
  durationSec: number;
  percent: number;
  updatedAtMs: number;
}

export interface ConcurrentSessionRecord {
  id: string;
  sessionId: string;
  deviceModel: string;
  platform: 'android' | 'web';
  activeChannel: string;
  lastSeenAtMs: number;
}

export interface PlaybackErrorLogRecord {
  id: string;
  ownerId: string;
  macAddress: string;
  channelTitle: string;
  streamHost: string;
  errorCode: string;
  errorMessage: string;
  platform: 'android' | 'web';
  appVersion: string;
  deviceModel: string;
  createdAt?: Timestamp;
  createdAtMs?: number;
}

export type MediaSection = 'live' | 'movies' | 'series';

export interface PlaylistItem {
  id: string;
  name: string;
  url: string;
  group: string;
  logo?: string;
  backdrop?: string;
  description?: string;
  year?: string;
  rating?: string;
  duration?: string;
  genre?: string;
  streamId?: string;
  seriesId?: string;
  xtreamType?: 'live' | 'vod' | 'series';
  containerExtension?: string;
  tvgId?: string;
  tvgName?: string;
  section?: MediaSection;
}

export const SCHEMA_LIMITS = {
  APP_NAME_MAX: 60,
  TAGLINE_MAX: 140,
  LOGO_URL_MAX: 500,
  BACKDROP_URL_MAX: 500,
  SUPPORT_CONTACT_MAX: 120,
  DISCLAIMER_MAX: 240,
  SERVER_NAME_MAX: 80,
  DNS_URL_MAX: 300,
  CLIENT_NAME_MAX: 80,
  DEVICE_KEY_MAX: 20,
  PLAYLIST_NAME_MAX: 80,
  PLAYLIST_URL_MAX: 500,
  EPG_URL_MAX: 500,
  ACTIVE_CHANNEL_MAX: 120,
  GLOBAL_USER_MAX: 120,
  GLOBAL_PASS_MAX: 120,
  ANNOUNCEMENT_TITLE_MAX: 100,
  ANNOUNCEMENT_BODY_MAX: 600,
  VERSION_CODE_MAX: 1000000,
  VERSION_NAME_MAX: 32,
  APK_URL_MAX: 500,
  UPDATE_NOTES_MAX: 500,
  NOTES_MAX: 240,
  MP_TOKEN_MAX: 300,
  MP_PUBLIC_KEY_MAX: 200,
  MP_WEBHOOK_SECRET_MAX: 200,
  MP_PLAN_TITLE_MAX: 80,
  MP_PAYER_EMAIL_MAX: 160,
  PIX_QR_CODE_MAX: 2000,
  PIX_QR_BASE64_MAX: 30000,
  PIX_TICKET_URL_MAX: 500,
  PIX_API_URL_MAX: 300,
  BRANCH_NAME_MAX: 80,
  BRANCH_CODE_MAX: 24,
  MANAGER_NAME_MAX: 80,
  CITY_MAX: 80,
  STATE_MAX: 40,
  ACCESS_EMAIL_MAX: 160,
  IP_RULE_LABEL_MAX: 80,
  IP_RULE_VALUE_MAX: 80,
  ACCESS_REASON_MAX: 160,
  RESELLER_NAME_MAX: 80,
  RESELLER_CONTACT_MAX: 120,
  RESELLER_PLAN_NAME_MAX: 80,
  RESELLER_USERNAME_MAX: 48,
  BACKUP_DNS_URLS_MAX: 600,
  LEGAL_URL_MAX: 500,
  PROFILE_NAME_MAX: 40,
  ITEM_KEY_MAX: 300,
  ERROR_CODE_MAX: 64,
  ERROR_MSG_MAX: 240,
  STREAM_HOST_MAX: 160,
  DEVICE_MODEL_MAX: 80,
  SESSION_ID_MAX: 64,
} as const;

export const SCHEMA_PATTERNS = {
  ID: /^[a-zA-Z0-9_-]+$/,
  MAC: /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/,
  DEVICE_KEY: /^[A-Z0-9-]+$/,
  DATE_ISO: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  HTTP_URL: /^https?:\/\/.+/i,
  SAFE_ASSET_PATH: /^\/src\/assets\/images\/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/,
} as const;

export const ACCENT_PRESETS: Record<
  AccentKey,
  {
    label: string;
    primary: string;
    hover: string;
    soft: string;
    border: string;
    text: string;
  }
> = {
  amber: {
    label: 'Âmbar',
    primary: '#d97706',
    hover: '#b45309',
    soft: 'rgba(217, 119, 6, 0.14)',
    border: 'rgba(245, 158, 11, 0.38)',
    text: '#fbbf24',
  },
  emerald: {
    label: 'Esmeralda',
    primary: '#059669',
    hover: '#047857',
    soft: 'rgba(5, 150, 105, 0.14)',
    border: 'rgba(52, 211, 153, 0.38)',
    text: '#34d399',
  },
  sky: {
    label: 'Cobalto',
    primary: '#0284c7',
    hover: '#0369a1',
    soft: 'rgba(2, 132, 199, 0.14)',
    border: 'rgba(56, 189, 248, 0.38)',
    text: '#38bdf8',
  },
  teal: {
    label: 'Turquesa',
    primary: '#0d9488',
    hover: '#0f766e',
    soft: 'rgba(13, 148, 136, 0.14)',
    border: 'rgba(45, 212, 191, 0.38)',
    text: '#2dd4bf',
  },
  rose: {
    label: 'Carmim',
    primary: '#e11d48',
    hover: '#be123c',
    soft: 'rgba(225, 29, 72, 0.14)',
    border: 'rgba(251, 113, 133, 0.38)',
    text: '#fb7185',
  },
  slate: {
    label: 'Grafite',
    primary: '#475569',
    hover: '#334155',
    soft: 'rgba(100, 116, 139, 0.2)',
    border: 'rgba(148, 163, 184, 0.38)',
    text: '#cbd5e1',
  },
};

export const DEFAULT_BACKDROP_PATH = '';
export const DEFAULT_FIRST_ACCESS_BACKDROP_PATH =
  '/src/assets/images/futuristic_player_backdrop_1798118430180.jpg';
export const DEFAULT_CHRISTIAN_BACKDROP_PATH =
  '/src/assets/images/christian_theme_backdrop_1798121775713.jpg';
export const ADMIN_BANNER_PATH = '';

export const LAYOUT_THEME_OPTIONS: {
  key: LayoutTheme;
  label: string;
  description: string;
}[] = [
  {
    key: 'hub',
    label: 'Central Profissional',
    description: 'Tela inicial em blocos grandes (Ao vivo, Filmes, Séries, Avisos) ideal para revenda e TV.',
  },
  {
    key: 'classic',
    label: 'Catálogo com Grade',
    description: 'Abre direto nas abas com categorias na lateral e cartões de capa em grade.',
  },
  {
    key: 'compact',
    label: 'Lista Compacta (TV Box)',
    description: 'Linhas amplas e leves para listas muito grandes e navegação rápida por controle remoto.',
  },
];

export const DEFAULT_BRANDING: Omit<WorkspaceBranding, 'ownerId'> = {
  appName: 'VeloPlayer',
  tagline: 'Reprodutor de mídia white-label para listas próprias e autorizadas.',
  logoUrl: '',
  backdropUrl: '',
  firstAccessBackdropUrl: DEFAULT_FIRST_ACCESS_BACKDROP_PATH,
  accentColor: 'amber',
  supportContact: '',
  disclaimerText:
    'Este reprodutor não fornece canais, filmes ou séries. Utilize apenas playlists próprias ou com autorização.',
  epgUrl: '',
  layoutTheme: 'hub',
  announcementTitle: '',
  announcementBody: '',
  announcementActive: false,
  latestVersionCode: 1,
  latestVersionName: '1.0.0',
  apkDownloadUrl: '',
  updateNotes: '',
  updateMandatory: false,
  updateActive: false,
  christianThemeEnabled: false,
  backupDnsUrls: '',
  maxConcurrentScreens: 1,
  expiryReminderDays: 5,
  supportQrUrl: '',
  termsUrl: '',
  privacyUrl: '',
  officialSiteUrl: '',
  streamProxyEnabled: false,
  streamTokenTtlMinutes: 120,
  parentalControlEnabled: true,
};
