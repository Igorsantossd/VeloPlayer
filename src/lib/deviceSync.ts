import { Timestamp, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  SCHEMA_LIMITS,
  type AccentKey,
  type ClientDevice,
  type DeviceConfigRecord,
  type DevicePresenceRecord,
  type DeviceStatus,
  type LayoutTheme,
} from '../types';
import { db } from './firebase';
import { computeDeviceLookupHash, type DeviceIdentity } from './deviceIdentity';

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string | number;
  timestampValue?: string;
}

interface FirestoreRestDoc {
  fields?: Record<string, FirestoreRestValue>;
}

const VALID_ACCENTS: AccentKey[] = ['amber', 'emerald', 'sky', 'rose', 'teal', 'slate'];
const VALID_LAYOUTS: LayoutTheme[] = ['hub', 'classic', 'compact'];

export const ONLINE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes window for 45s-60s heartbeats

// Tracks difference between server clock and local browser/device clock (serverMs - localMs)
// so devices/browsers with a fast clock don't falsely display everyone as offline.
let serverClockOffsetMs = 0;

function updateServerClockOffset(response: Response | null, explicitServerIso?: string) {
  let serverMs = 0;
  if (explicitServerIso) {
    const parsed = Date.parse(explicitServerIso);
    if (Number.isFinite(parsed)) serverMs = parsed;
  }
  if (!serverMs && response) {
    const dateHeader = response.headers.get('date');
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed)) serverMs = parsed;
    }
  }
  if (serverMs > 0) {
    serverClockOffsetMs = serverMs - Date.now();
  }
}

export function getServerNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

export async function syncServerClockOnce(): Promise<void> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(window.location.origin, {
        method: 'HEAD',
        cache: 'no-store',
        signal: controller.signal,
      });
      updateServerClockOffset(res);
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    // Non-fatal; fallback to local clock
  }
}

function str(fields: Record<string, FirestoreRestValue>, key: string, fallback = ''): string {
  const val = fields[key]?.stringValue;
  return typeof val === 'string' ? val : fallback;
}

function bool(fields: Record<string, FirestoreRestValue>, key: string, fallback = false): boolean {
  const val = fields[key]?.booleanValue;
  return typeof val === 'boolean' ? val : fallback;
}

function intVal(fields: Record<string, FirestoreRestValue>, key: string, fallback = 0): number {
  const raw = fields[key]?.integerValue;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) return parseInt(raw.trim(), 10);
  return fallback;
}

function parseRestDeviceConfig(docData: FirestoreRestDoc): DeviceConfigRecord | null {
  const f = docData.fields;
  if (!f) return null;
  const rawAccent = str(f, 'accentColor', 'amber') as AccentKey;
  const accentColor: AccentKey = VALID_ACCENTS.includes(rawAccent) ? rawAccent : 'amber';
  const rawLayout = str(f, 'layoutTheme', 'hub') as LayoutTheme;
  const layoutTheme: LayoutTheme = VALID_LAYOUTS.includes(rawLayout) ? rawLayout : 'hub';
  const rawStatus = str(f, 'status', 'active');
  const status: DeviceStatus = rawStatus === 'suspended' ? 'suspended' : 'active';

  return {
    ownerId: str(f, 'ownerId'),
    appName: str(f, 'appName', 'VeloPlayer'),
    tagline: str(f, 'tagline'),
    logoUrl: str(f, 'logoUrl'),
    backdropUrl: str(f, 'backdropUrl'),
    firstAccessBackdropUrl: str(f, 'firstAccessBackdropUrl'),
    accentColor,
    supportContact: str(f, 'supportContact'),
    disclaimerText: str(f, 'disclaimerText'),
    serverDns: str(f, 'serverDns'),
    playlistUrl: str(f, 'playlistUrl'),
    epgUrl: str(f, 'epgUrl'),
    status,
    expiresAt: str(f, 'expiresAt'),
    layoutTheme,
    announcementTitle: str(f, 'announcementTitle'),
    announcementBody: str(f, 'announcementBody'),
    announcementActive: bool(f, 'announcementActive', false),
    latestVersionCode: intVal(f, 'latestVersionCode', 1),
    latestVersionName: str(f, 'latestVersionName', '1.0.0'),
    apkDownloadUrl: str(f, 'apkDownloadUrl'),
    updateNotes: str(f, 'updateNotes'),
    updateMandatory: bool(f, 'updateMandatory', false),
    updateActive: bool(f, 'updateActive', false),
    pixEnabled: bool(f, 'pixEnabled', false),
    pixPlanTitle: str(f, 'pixPlanTitle', 'Pacote Mensal'),
    pixMonthlyPriceCents: intVal(f, 'pixMonthlyPriceCents', 3000),
    pixMonthlyDays: intVal(f, 'pixMonthlyDays', 30),
    pixApiBaseUrl: str(f, 'pixApiBaseUrl', ''),
    christianThemeEnabled: bool(f, 'christianThemeEnabled', false),
    backupDnsUrls: str(f, 'backupDnsUrls', ''),
    maxConcurrentScreens: Math.max(1, Math.min(10, intVal(f, 'maxConcurrentScreens', 1))),
    expiryReminderDays: Math.max(0, Math.min(30, intVal(f, 'expiryReminderDays', 5))),
    supportQrUrl: str(f, 'supportQrUrl', ''),
    termsUrl: str(f, 'termsUrl', ''),
    privacyUrl: str(f, 'privacyUrl', ''),
    officialSiteUrl: str(f, 'officialSiteUrl', ''),
    streamProxyEnabled: bool(f, 'streamProxyEnabled', false),
    streamTokenTtlMinutes: Math.max(10, Math.min(720, intVal(f, 'streamTokenTtlMinutes', 120))),
    parentalControlEnabled: bool(f, 'parentalControlEnabled', true),
  };
}

export type DeviceSyncResult =
  | { state: 'linked'; config: DeviceConfigRecord }
  | { state: 'unlinked' }
  | { state: 'error'; errorMessage: string };

export async function fetchDeviceConfigByIdentity(
  identity: DeviceIdentity,
): Promise<DeviceSyncResult> {
  const hash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId,
  )}/documents/deviceConfigs/${encodeURIComponent(hash)}?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    updateServerClockOffset(response);

    if (response.status === 404) {
      return { state: 'unlinked' };
    }

    if (response.status === 403) {
      return {
        state: 'error',
        errorMessage: 'Acesso negado ao sincronizar (HTTP 403). Verifique as regras do Firestore.',
      };
    }

    if (!response.ok) {
      return {
        state: 'error',
        errorMessage: `Falha ao consultar o painel (HTTP ${response.status}).`,
      };
    }

    const json = (await response.json()) as FirestoreRestDoc;
    const config = parseRestDeviceConfig(json);
    if (!config) {
      return { state: 'unlinked' };
    }

    return { state: 'linked', config };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { state: 'error', errorMessage: 'Tempo esgotado ao conectar ao painel.' };
    }
    return {
      state: 'error',
      errorMessage: 'Sem conexão com a internet para sincronizar com o painel.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export interface PresenceHeartbeatTarget {
  commitUrl: string;
  docName: string;
  hash: string;
}

export async function buildPresenceHeartbeatTarget(
  identity: DeviceIdentity,
): Promise<PresenceHeartbeatTarget> {
  const hash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const dbPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}`;
  return {
    hash,
    docName: `${dbPath}/documents/devicePresence/${hash}`,
    commitUrl: `https://firestore.googleapis.com/v1/${dbPath}/documents:commit?key=${encodeURIComponent(
      firebaseConfig.apiKey,
    )}`,
  };
}

export async function sendDevicePresenceHeartbeat(
  identity: DeviceIdentity,
  payload: {
    sessionStartedAtMs: number;
    activeChannel?: string;
    appMode?: 'player' | 'web';
  },
): Promise<boolean> {
  const target = await buildPresenceHeartbeatTarget(identity);
  const serverNow = getServerNowMs();
  const startedMs = Math.max(0, Math.min(payload.sessionStartedAtMs, serverNow));
  const sessionMinutes = Math.max(0, Math.min(10080, Math.floor((serverNow - startedMs) / 60000)));
  const activeChannel = (payload.activeChannel ?? '').trim().slice(0, SCHEMA_LIMITS.ACTIVE_CHANNEL_MAX);
  const appMode = payload.appMode === 'web' ? 'web' : 'player';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(target.commitUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: target.docName,
              fields: {
                sessionStartedAt: { timestampValue: new Date(startedMs).toISOString() },
                sessionMinutes: { integerValue: String(sessionMinutes) },
                activeChannel: { stringValue: activeChannel },
                appMode: { stringValue: appMode },
              },
            },
            updateTransforms: [
              {
                fieldPath: 'lastSeenAt',
                setToServerValue: 'REQUEST_TIME',
              },
            ],
          },
        ],
      }),
    });
    if (response.ok) {
      try {
        const json = (await response.json()) as { commitTime?: string };
        updateServerClockOffset(response, json?.commitTime);
      } catch {
        updateServerClockOffset(response);
      }
      return true;
    }
  } catch {
    // Fallback to Firestore Web SDK below
  } finally {
    clearTimeout(timeout);
  }

  // Fallback: write directly through Firestore SDK (handles retries & WebView quirks)
  try {
    await setDoc(doc(db, 'devicePresence', target.hash), {
      lastSeenAt: serverTimestamp(),
      sessionStartedAt: Timestamp.fromMillis(startedMs),
      sessionMinutes,
      activeChannel,
      appMode,
    });
    return true;
  } catch {
    return false;
  }
}

function toEpochMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as { toMillis?: () => number }).toMillis;
    if (typeof fn === 'function') return fn();
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export async function fetchDevicesPresence(
  devices: Pick<ClientDevice, 'id' | 'macAddress' | 'deviceKey'>[],
): Promise<Map<string, DevicePresenceRecord>> {
  const result = new Map<string, DevicePresenceRecord>();
  if (devices.length === 0) return result;

  // Keep local browser clock calibrated against server once in a while so skewed clocks stay accurate
  void syncServerClockOnce();

  const subset = devices.slice(0, 250);
  const chunkSize = 15;

  for (let i = 0; i < subset.length; i += chunkSize) {
    const chunk = subset.slice(i, i + chunkSize);
    await Promise.all(
      chunk.map(async (device) => {
        try {
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          const snap = await getDoc(doc(db, 'devicePresence', hash));
          if (!snap.exists()) return;
          const data = snap.data() as Record<string, unknown>;
          const lastSeenAtMs = toEpochMs(data.lastSeenAt);
          if (!lastSeenAtMs) return;
          const sessionStartedAtMs = toEpochMs(data.sessionStartedAt) || lastSeenAtMs;
          const rawMinutes = typeof data.sessionMinutes === 'number' ? data.sessionMinutes : 0;
          result.set(device.id, {
            lastSeenAtMs,
            sessionStartedAtMs,
            sessionMinutes: Math.max(0, Math.min(10080, Math.trunc(rawMinutes))),
            activeChannel: typeof data.activeChannel === 'string' ? data.activeChannel : '',
            appMode: data.appMode === 'web' ? 'web' : 'player',
          });
        } catch {
          // Ignore individual lookup errors so other devices still render
        }
      }),
    );
  }

  return result;
}

export function isPresenceOnline(
  record: DevicePresenceRecord | undefined,
  nowMs = getServerNowMs(),
): boolean {
  if (!record || !record.lastSeenAtMs) return false;
  return nowMs - record.lastSeenAtMs <= ONLINE_THRESHOLD_MS;
}

export function formatMinutesPtBr(minutes: number): string {
  const safe = Math.max(0, Math.trunc(minutes));
  if (safe < 1) return 'menos de 1 min';
  if (safe < 60) return `${safe} min`;
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  return rest > 0 ? `${hours}h ${rest}min` : `${hours}h`;
}

export function formatTimeAgoPtBr(lastSeenAtMs: number, nowMs = getServerNowMs()): string {
  if (!lastSeenAtMs) return 'nunca acessou';
  const diffMin = Math.max(0, Math.floor((nowMs - lastSeenAtMs) / 60000));
  if (diffMin < 1) return 'agora';
  if (diffMin < 60) return `há ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `há ${hours}h`;
  const days = Math.floor(hours / 24);
  return `há ${days}d`;
}
