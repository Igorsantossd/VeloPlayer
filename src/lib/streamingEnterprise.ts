import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  SCHEMA_LIMITS,
  type AccentKey,
  type BroadcastCategory,
  type BroadcastNoticeRecord,
  type ConcurrentSessionRecord,
  type MediaSection,
  type ViewerProfileRecord,
  type WatchProgressRecord,
} from '../types';
import { computeDeviceLookupHash, type DeviceIdentity } from './deviceIdentity';
import { db } from './firebase';

export interface LocalDeviceSettings {
  parentalPinHash: string;
  parentalEnabled: boolean;
  activeProfileId: string;
  preferredAudioLang: string;
  preferredSubtitleLang: string;
}

const VALID_ACCENTS: ReadonlySet<string> = new Set([
  'amber',
  'emerald',
  'sky',
  'rose',
  'teal',
  'slate',
]);

function normalizeAccentColor(raw: unknown): AccentKey {
  return typeof raw === 'string' && VALID_ACCENTS.has(raw) ? (raw as AccentKey) : 'sky';
}

function normalizeBroadcastCategory(raw: unknown): BroadcastCategory {
  if (raw === 'maintenance' || raw === 'news' || raw === 'billing') return raw;
  return 'notice';
}

function normalizeSection(raw: unknown): MediaSection {
  if (raw === 'live' || raw === 'series') return raw;
  return 'movies';
}

const LOCAL_PROGRESS_KEY_PREFIX = 'vp_watch_progress_v1_';
const LOCAL_SESSION_ID_KEY = 'vp_session_id_v1';
const LOCAL_ACTIVE_PROFILE_PREFIX = 'vp_active_profile_v1_';
const LOCAL_PIN_FALLBACK_PREFIX = 'vp_parental_pin_v1_';

export const CONCURRENT_SESSION_TTL_MS = 3 * 60 * 1000;

export function parseBackupDnsUrls(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\r\n,;]+/)) {
    const clean = part.trim().replace(/\/+$/, '');
    if (!clean) continue;
    if (!/^https?:\/\//i.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 6) break;
  }
  return out;
}

export function buildFailoverStreamUrls(
  primaryUrl: string,
  primaryDns: string | undefined | null,
  backupDnsRaw: string | undefined | null,
): string[] {
  const base = primaryUrl.trim();
  if (!base) return [];
  const list: string[] = [base];
  const seen = new Set<string>([base]);
  const backups = parseBackupDnsUrls(backupDnsRaw);
  if (backups.length === 0) return list;

  let primaryOrigin = '';
  try {
    primaryOrigin = new URL(base).origin;
  } catch {
    return list;
  }
  const declaredDns = (primaryDns || '').trim().replace(/\/+$/, '');
  let declaredOrigin = '';
  if (declaredDns) {
    try {
      declaredOrigin = new URL(declaredDns).origin;
    } catch {
      declaredOrigin = '';
    }
  }

  for (const backupBase of backups) {
    let backupOrigin = '';
    try {
      backupOrigin = new URL(backupBase).origin;
    } catch {
      continue;
    }
    if (backupOrigin === primaryOrigin) continue;

    let candidate = '';
    if (declaredOrigin && base.startsWith(declaredOrigin)) {
      candidate = `${backupBase}${base.slice(declaredOrigin.length)}`;
    } else if (base.startsWith(primaryOrigin)) {
      candidate = `${backupOrigin}${base.slice(primaryOrigin.length)}`;
    }
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      list.push(candidate);
    }
  }
  return list;
}

const ADULT_REGEX =
  /\b(adult[oa]?|xxx|18\+|er[oó]tic[oa]?|porn[oô]?|sexo|hot\s*club|playboy|sexy\s*hot|brasilerinha|brazzers|hentai|nsfw|onlyfans)\b/i;

export function isAdultOrRestrictedItem(input: {
  title?: string;
  group?: string;
  name?: string;
  category?: string;
}): boolean {
  const haystack = [input.title, input.group, input.name, input.category].filter(Boolean).join(' ');
  return ADULT_REGEX.test(haystack);
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4).slice(0, 64);
}

export async function hashParentalPin(lookupHash: string, pin: string): Promise<string> {
  const cleanPin = pin.replace(/\D/g, '').slice(0, 8);
  if (!cleanPin) return '';
  return sha256Hex(`veloplayer-pin:${lookupHash}:${cleanPin}`);
}

export async function computeItemHash(itemKey: string): Promise<string> {
  return sha256Hex(`vp-item:${itemKey.trim()}`);
}

export function getOrCreateSessionId(): string {
  try {
    const existing = sessionStorage.getItem(LOCAL_SESSION_ID_KEY);
    if (existing && /^[a-zA-Z0-9_\-]{8,64}$/.test(existing)) return existing;
    const rand =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
    const next = `sess_${rand.slice(0, 28)}`;
    sessionStorage.setItem(LOCAL_SESSION_ID_KEY, next);
    return next;
  } catch {
    return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function loadActiveProfileIdLocal(lookupHash: string): string {
  try {
    return localStorage.getItem(`${LOCAL_ACTIVE_PROFILE_PREFIX}${lookupHash}`) || '';
  } catch {
    return '';
  }
}

export function saveActiveProfileIdLocal(lookupHash: string, profileId: string): void {
  try {
    if (profileId) {
      localStorage.setItem(`${LOCAL_ACTIVE_PROFILE_PREFIX}${lookupHash}`, profileId);
    } else {
      localStorage.removeItem(`${LOCAL_ACTIVE_PROFILE_PREFIX}${lookupHash}`);
    }
  } catch {
    // ignore storage errors
  }
}

export async function fetchDeviceSettings(identity: DeviceIdentity): Promise<LocalDeviceSettings> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  try {
    const snap = await getDoc(doc(db, 'deviceSettings', lookupHash));
    if (snap.exists()) {
      const d = snap.data() as Record<string, unknown>;
      const pinHash = typeof d.parentalPinHash === 'string' ? d.parentalPinHash : '';
      return {
        parentalPinHash: pinHash,
        parentalEnabled: Boolean(pinHash),
        activeProfileId: loadActiveProfileIdLocal(lookupHash),
        preferredAudioLang: '',
        preferredSubtitleLang: '',
      };
    }
  } catch {
    // Fallback to localStorage below
  }
  let localPinHash = '';
  try {
    localPinHash = localStorage.getItem(`${LOCAL_PIN_FALLBACK_PREFIX}${lookupHash}`) || '';
  } catch {
    localPinHash = '';
  }
  return {
    parentalPinHash: localPinHash,
    parentalEnabled: Boolean(localPinHash),
    activeProfileId: loadActiveProfileIdLocal(lookupHash),
    preferredAudioLang: '',
    preferredSubtitleLang: '',
  };
}

export async function saveParentalPin(
  identity: DeviceIdentity,
  pinPlain: string,
  enabled: boolean,
  ownerId = '',
): Promise<{ pinHash: string; enabled: boolean }> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const pinHash = enabled && pinPlain.trim() ? await hashParentalPin(lookupHash, pinPlain) : '';
  const finalEnabled = Boolean(enabled && pinHash);
  try {
    if (pinHash) {
      localStorage.setItem(`${LOCAL_PIN_FALLBACK_PREFIX}${lookupHash}`, pinHash);
    } else {
      localStorage.removeItem(`${LOCAL_PIN_FALLBACK_PREFIX}${lookupHash}`);
    }
  } catch {
    // ignore
  }
  if (!ownerId || ownerId === 'device' || ownerId === 'local') {
    return { pinHash, enabled: finalEnabled };
  }
  try {
    const settingsRef = doc(db, 'deviceSettings', lookupHash);
    const existing = await getDoc(settingsRef);
    if (existing.exists()) {
      await updateDoc(settingsRef, {
        parentalPinHash: pinHash,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(settingsRef, {
        ownerId: ownerId.slice(0, 128),
        parentalPinHash: pinHash,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-fatal: localStorage fallback keeps UX working offline
  }
  return { pinHash, enabled: finalEnabled };
}

export async function saveActiveProfileToSettings(
  identity: DeviceIdentity,
  profileId: string,
  _currentSettings?: LocalDeviceSettings,
): Promise<void> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  saveActiveProfileIdLocal(lookupHash, profileId);
}

export async function fetchViewerProfiles(identity: DeviceIdentity): Promise<ViewerProfileRecord[]> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  try {
    const snap = await getDocs(query(collection(db, 'deviceProfiles', lookupHash, 'profiles'), limit(10)));
    const items: ViewerProfileRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      items.push({
        id: docSnap.id,
        name: typeof d.name === 'string' ? d.name : 'Perfil',
        avatarColor: normalizeAccentColor(d.avatarColor),
        isKids: d.isKids === true,
        pinProtected: d.pinProtected === true,
      });
    });
    return items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  } catch {
    return [];
  }
}

export async function createViewerProfile(
  identity: DeviceIdentity,
  draft: { name: string; avatarColor: string; isKids: boolean; pinProtected: boolean },
): Promise<ViewerProfileRecord> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const safeName = draft.name.trim().slice(0, SCHEMA_LIMITS.PROFILE_NAME_MAX) || 'Perfil';
  const safeColor = normalizeAccentColor(draft.avatarColor);
  const id = `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const record: ViewerProfileRecord = {
    id,
    name: safeName,
    avatarColor: safeColor,
    isKids: Boolean(draft.isKids),
    pinProtected: Boolean(draft.pinProtected),
  };
  await setDoc(doc(db, 'deviceProfiles', lookupHash, 'profiles', id), {
    name: record.name,
    avatarColor: record.avatarColor,
    isKids: record.isKids,
    pinProtected: record.pinProtected,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return record;
}

export async function updateViewerProfile(
  identity: DeviceIdentity,
  profileId: string,
  draft: { name: string; avatarColor: string; isKids: boolean; pinProtected: boolean },
): Promise<void> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  await updateDoc(doc(db, 'deviceProfiles', lookupHash, 'profiles', profileId), {
    name: draft.name.trim().slice(0, SCHEMA_LIMITS.PROFILE_NAME_MAX) || 'Perfil',
    avatarColor: normalizeAccentColor(draft.avatarColor),
    isKids: Boolean(draft.isKids),
    pinProtected: Boolean(draft.pinProtected),
    updatedAt: serverTimestamp(),
  });
}

export async function deleteViewerProfile(
  identity: DeviceIdentity,
  profileId: string,
): Promise<void> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  await deleteDoc(doc(db, 'deviceProfiles', lookupHash, 'profiles', profileId));
}

function readLocalWatchProgress(lookupHash: string): WatchProgressRecord[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_PROGRESS_KEY_PREFIX}${lookupHash}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as WatchProgressRecord[]) : [];
  } catch {
    return [];
  }
}

function writeLocalWatchProgress(lookupHash: string, items: WatchProgressRecord[]): void {
  try {
    localStorage.setItem(
      `${LOCAL_PROGRESS_KEY_PREFIX}${lookupHash}`,
      JSON.stringify(items.slice(0, 40)),
    );
  } catch {
    // ignore quota errors
  }
}

export async function fetchWatchProgress(identity: DeviceIdentity): Promise<WatchProgressRecord[]> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const local = readLocalWatchProgress(lookupHash);
  try {
    const snap = await getDocs(
      query(collection(db, 'deviceProgress', lookupHash, 'items'), limit(40)),
    );
    const byId = new Map<string, WatchProgressRecord>();
    for (const item of local) {
      if (item.id) byId.set(item.id, item);
    }
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const updated =
        d.updatedAt && typeof d.updatedAt === 'object' && 'toMillis' in d.updatedAt
          ? (d.updatedAt as { toMillis: () => number }).toMillis()
          : Date.now();
      const pos = typeof d.positionSec === 'number' ? Math.max(0, Math.floor(d.positionSec)) : 0;
      const dur = typeof d.durationSec === 'number' ? Math.max(0, Math.floor(d.durationSec)) : 0;
      const pct =
        typeof d.percent === 'number'
          ? Math.max(0, Math.min(100, Math.round(d.percent)))
          : dur > 0
            ? Math.max(0, Math.min(100, Math.round((pos * 100) / dur)))
            : 0;
      const rec: WatchProgressRecord = {
        id: docSnap.id,
        itemKey: typeof d.itemKey === 'string' ? d.itemKey : docSnap.id,
        title: typeof d.title === 'string' ? d.title : 'Título',
        group: typeof d.group === 'string' ? d.group : '',
        section: normalizeSection(d.section),
        logo: typeof d.logo === 'string' ? d.logo : '',
        url: typeof d.url === 'string' ? d.url : '',
        positionSec: pos,
        durationSec: dur,
        percent: pct,
        updatedAtMs: updated,
      };
      const prev = byId.get(rec.id);
      if (!prev || rec.updatedAtMs >= prev.updatedAtMs) {
        byId.set(rec.id, rec);
      }
    });
    const merged = Array.from(byId.values())
      .filter((i) => i.url && i.durationSec > 30 && i.positionSec >= 10 && i.positionSec < i.durationSec * 0.96)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, 24);
    writeLocalWatchProgress(lookupHash, merged);
    return merged;
  } catch {
    return local
      .filter((i) => i.url && i.durationSec > 30 && i.positionSec >= 10 && i.positionSec < i.durationSec * 0.96)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, 24);
  }
}

export async function saveWatchProgress(
  identity: DeviceIdentity,
  entry: Omit<WatchProgressRecord, 'id' | 'percent' | 'updatedAtMs'>,
): Promise<WatchProgressRecord | null> {
  if (!entry.url || entry.url.length > 600 || entry.durationSec < 30 || entry.positionSec < 5) {
    return null;
  }
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const itemHash = await computeItemHash(entry.itemKey);
  const nowMs = Date.now();
  const pos = Math.max(0, Math.min(86400, Math.floor(entry.positionSec)));
  const dur = Math.max(0, Math.min(86400, Math.floor(entry.durationSec)));
  const pct = dur > 0 ? Math.max(0, Math.min(100, Math.round((pos * 100) / dur))) : 0;
  const safeRecord: WatchProgressRecord = {
    id: itemHash,
    itemKey: entry.itemKey.slice(0, SCHEMA_LIMITS.ITEM_KEY_MAX),
    title: entry.title.slice(0, 140) || 'Título',
    group: (entry.group || '').slice(0, 80),
    section: normalizeSection(entry.section),
    logo: (entry.logo || '').slice(0, 500),
    url: entry.url.slice(0, 600),
    positionSec: pos,
    durationSec: dur,
    percent: pct,
    updatedAtMs: nowMs,
  };

  // Mark as completed if >= 95%
  if (safeRecord.durationSec > 0 && safeRecord.positionSec >= safeRecord.durationSec * 0.95) {
    await removeWatchProgress(identity, itemHash);
    return null;
  }

  const local = readLocalWatchProgress(lookupHash).filter((i) => i.id !== itemHash);
  writeLocalWatchProgress(lookupHash, [safeRecord, ...local].slice(0, 30));

  try {
    await setDoc(doc(db, 'deviceProgress', lookupHash, 'items', itemHash), {
      itemKey: safeRecord.itemKey,
      title: safeRecord.title,
      url: safeRecord.url,
      group: safeRecord.group,
      logo: safeRecord.logo,
      section: safeRecord.section,
      positionSec: safeRecord.positionSec,
      durationSec: safeRecord.durationSec,
      percent: safeRecord.percent,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Local cache still keeps resume functional
  }
  return safeRecord;
}

export async function removeWatchProgress(
  identity: DeviceIdentity,
  itemHash: string,
): Promise<void> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const local = readLocalWatchProgress(lookupHash).filter((i) => i.id !== itemHash);
  writeLocalWatchProgress(lookupHash, local);
  try {
    await deleteDoc(doc(db, 'deviceProgress', lookupHash, 'items', itemHash));
  } catch {
    // ignore
  }
}

export async function buildNativeProgressTarget(
  identity: DeviceIdentity,
  itemKey: string,
): Promise<{ commitUrl: string; docName: string; itemHash: string }> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const itemHash = await computeItemHash(itemKey);
  const dbPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}`;
  return {
    itemHash,
    docName: `${dbPath}/documents/deviceProgress/${lookupHash}/items/${itemHash}`,
    commitUrl: `https://firestore.googleapis.com/v1/${dbPath}/documents:commit?key=${encodeURIComponent(
      firebaseConfig.apiKey,
    )}`,
  };
}

export async function buildNativeErrorLogTarget(ownerId: string): Promise<{
  commitUrl: string;
  docName: string;
  logId: string;
}> {
  const logId = `err_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const dbPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}`;
  return {
    logId,
    docName: `${dbPath}/documents/playbackErrorLogs/${logId}`,
    commitUrl: `https://firestore.googleapis.com/v1/${dbPath}/documents:commit?key=${encodeURIComponent(
      firebaseConfig.apiKey,
    )}`,
  };
}

function toMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val) {
    const fn = (val as { toMillis?: () => number }).toMillis;
    if (typeof fn === 'function') return fn();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return 0;
}

export async function listActiveConcurrentSessions(
  identity: DeviceIdentity,
): Promise<ConcurrentSessionRecord[]> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  try {
    const snap = await getDocs(
      query(collection(db, 'deviceSessions', lookupHash, 'sessions'), limit(20)),
    );
    const now = Date.now();
    const active: ConcurrentSessionRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const lastMs = toMs(d.lastSeenAt);
      if (lastMs > 0 && now - lastMs > CONCURRENT_SESSION_TTL_MS) {
        void deleteDoc(docSnap.ref).catch(() => {});
        return;
      }
      active.push({
        id: docSnap.id,
        sessionId: docSnap.id,
        deviceModel: typeof d.deviceModel === 'string' ? d.deviceModel : 'Dispositivo',
        platform: d.platform === 'android' ? 'android' : 'web',
        activeChannel: typeof d.activeChannel === 'string' ? d.activeChannel : '',
        lastSeenAtMs: lastMs || now,
      });
    });
    return active.sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
  } catch {
    return [];
  }
}

export async function registerOrHeartbeatConcurrentSession(
  identity: DeviceIdentity,
  params: {
    sessionId: string;
    deviceModel: string;
    platform: 'android' | 'web';
    activeChannel?: string;
    maxConcurrentScreens: number;
  },
): Promise<{ allowed: boolean; activeSessions: ConcurrentSessionRecord[] }> {
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  const maxScreens = Math.max(1, Math.min(10, params.maxConcurrentScreens || 1));
  const sessions = await listActiveConcurrentSessions(identity);
  const others = sessions.filter((s) => s.sessionId !== params.sessionId);

  if (others.length >= maxScreens) {
    return { allowed: false, activeSessions: sessions };
  }

  try {
    await setDoc(doc(db, 'deviceSessions', lookupHash, 'sessions', params.sessionId), {
      sessionId: params.sessionId.slice(0, SCHEMA_LIMITS.SESSION_ID_MAX),
      deviceModel: (params.deviceModel || 'Dispositivo').slice(0, SCHEMA_LIMITS.DEVICE_MODEL_MAX),
      platform: params.platform === 'android' ? 'android' : 'web',
      activeChannel: (params.activeChannel || '').slice(0, SCHEMA_LIMITS.ACTIVE_CHANNEL_MAX),
      lastSeenAt: serverTimestamp(),
    });
  } catch {
    // Allow playback gracefully if offline or rules not yet propagated
  }
  return { allowed: true, activeSessions: sessions };
}

export async function removeConcurrentSession(
  identity: DeviceIdentity,
  sessionId: string,
): Promise<void> {
  if (!sessionId) return;
  const lookupHash = await computeDeviceLookupHash(identity.macAddress, identity.deviceKey);
  try {
    await deleteDoc(doc(db, 'deviceSessions', lookupHash, 'sessions', sessionId));
  } catch {
    // ignore
  }
}

const errorLogThrottleMap = new Map<string, number>();

export async function recordPlaybackErrorLog(params: {
  ownerId: string;
  macAddress: string;
  channelTitle: string;
  streamUrl: string;
  errorCode: string;
  errorMessage: string;
  appVersion: string;
  platform: 'android' | 'web';
  deviceModel?: string;
}): Promise<void> {
  if (!params.ownerId) return;
  let streamHost = 'desconhecido';
  try {
    streamHost = new URL(params.streamUrl).host.slice(0, SCHEMA_LIMITS.STREAM_HOST_MAX);
  } catch {
    streamHost = 'url-invalida';
  }
  const throttleKey = `${params.macAddress}|${streamHost}|${params.errorCode}`;
  const now = Date.now();
  const last = errorLogThrottleMap.get(throttleKey) ?? 0;
  if (now - last < 90_000) return;
  errorLogThrottleMap.set(throttleKey, now);

  const logId = `err_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    await setDoc(doc(db, 'playbackErrorLogs', logId), {
      ownerId: params.ownerId.slice(0, 128),
      macAddress: params.macAddress.trim().toUpperCase().slice(0, 17),
      channelTitle: (params.channelTitle || 'Sem título').slice(0, 140),
      streamHost,
      errorCode: (params.errorCode || 'PLAYBACK_ERROR').slice(0, SCHEMA_LIMITS.ERROR_CODE_MAX),
      errorMessage: (params.errorMessage || 'Falha ao reproduzir transmissão.').slice(
        0,
        SCHEMA_LIMITS.ERROR_MSG_MAX,
      ),
      platform: params.platform === 'android' ? 'android' : 'web',
      appVersion: (params.appVersion || '1.0.0').slice(0, 32),
      deviceModel: (params.deviceModel || (params.platform === 'android' ? 'Android' : 'Navegador')).slice(
        0,
        SCHEMA_LIMITS.DEVICE_MODEL_MAX,
      ),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal diagnostic log
  }
}

export async function fetchWorkspaceBroadcasts(ownerId: string): Promise<BroadcastNoticeRecord[]> {
  if (!ownerId) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'workspaces', ownerId, 'broadcasts'),
        where('active', '==', true),
        limit(10),
      ),
    );
    const items: BroadcastNoticeRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      items.push({
        id: docSnap.id,
        ownerId: typeof d.ownerId === 'string' ? d.ownerId : ownerId,
        title: typeof d.title === 'string' ? d.title : '',
        body: typeof d.body === 'string' ? d.body : '',
        category: normalizeBroadcastCategory(d.category),
        active: d.active === true,
        createdAtMs: toMs(d.createdAt),
      });
    });
    return items.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
  } catch {
    return [];
  }
}

export async function requestSignedStreamUrl(
  apiBaseUrl: string,
  identity: DeviceIdentity,
  targetUrl: string,
): Promise<string | null> {
  const cleanTarget = targetUrl.trim();
  if (!/^https?:\/\//i.test(cleanTarget)) return null;
  const base = (apiBaseUrl || '').trim().replace(/\/+$/, '');
  const endpoint = base
    ? `${base}/api/stream/token`
    : typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
      ? `${window.location.origin}/api/stream/token`
      : '';
  if (!endpoint) return null;

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        macAddress: identity.macAddress,
        deviceKey: identity.deviceKey,
        url: cleanTarget,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { enabled?: boolean; proxyUrl?: string };
    if (data.enabled && typeof data.proxyUrl === 'string' && /^https?:\/\//i.test(data.proxyUrl)) {
      return data.proxyUrl;
    }
    return null;
  } catch {
    return null;
  }
}

export interface StreamProbeResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  contentType: string;
  finalHost?: string;
  error?: string;
}

export async function testStreamUrlAdmin(
  idToken: string,
  url: string,
  apiBaseUrl = '',
): Promise<StreamProbeResult> {
  const base = apiBaseUrl.trim().replace(/\/+$/, '');
  const endpoint = base ? `${base}/api/stream/test-url` : '/api/stream/test-url';
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ url: url.trim() }),
    signal: AbortSignal.timeout(12000),
  });
  const data = (await resp.json().catch(() => null)) as StreamProbeResult | null;
  if (!data) {
    return { ok: false, status: resp.status, latencyMs: 0, contentType: '', error: 'Resposta inválida do servidor.' };
  }
  return data;
}
