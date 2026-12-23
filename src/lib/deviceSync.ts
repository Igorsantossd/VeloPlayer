import firebaseConfig from '../../firebase-applet-config.json';
import type { AccentKey, DeviceConfigRecord, DeviceStatus, LayoutTheme } from '../types';
import { computeDeviceLookupHash, type DeviceIdentity } from './deviceIdentity';

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string | number;
}

interface FirestoreRestDoc {
  fields?: Record<string, FirestoreRestValue>;
}

const VALID_ACCENTS: AccentKey[] = ['amber', 'emerald', 'sky', 'rose', 'teal', 'slate'];
const VALID_LAYOUTS: LayoutTheme[] = ['hub', 'classic', 'compact'];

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
    accentColor,
    supportContact: str(f, 'supportContact'),
    disclaimerText: str(f, 'disclaimerText'),
    serverDns: str(f, 'serverDns'),
    playlistUrl: str(f, 'playlistUrl'),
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
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });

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
