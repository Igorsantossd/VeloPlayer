import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  SCHEMA_LIMITS,
  type IpRuleRecord,
  type IpRuleType,
  type PublicSecurityPolicy,
} from '../types';
import { computeDeviceLookupHash, computeIpLookupHash } from './deviceIdentity';
import { db } from './firebase';
import { normalizeMacInput } from './validators';

export interface ClientGeoInfo {
  ip: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  isp: string;
}

export interface AccessEvaluation {
  blocked: boolean;
  reason: string;
}

interface FirestoreRestValue {
  stringValue?: string;
  arrayValue?: { values?: Array<{ stringValue?: string }> };
}

interface FirestoreRestDoc {
  fields?: Record<string, FirestoreRestValue>;
}

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const CIDR_RE =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}\/(3[0-2]|[12]?\d)$/;
const COUNTRY_CODE_RE = /^[A-Z]{2}$/;
const ACCESS_LOG_SESSION_KEY = 'vp_access_log_sig_v1';

export function normalizeIpRuleValue(type: IpRuleType, raw: string): string {
  const trimmed = raw.trim();
  if (type === 'country') return trimmed.toUpperCase().slice(0, 2);
  if (type === 'region') return trimmed.slice(0, SCHEMA_LIMITS.IP_RULE_VALUE_MAX);
  return trimmed.replace(/\s+/g, '').slice(0, SCHEMA_LIMITS.IP_RULE_VALUE_MAX);
}

export function isValidIpv4(ip: string): boolean {
  return IPV4_RE.test(ip.trim());
}

export function isValidIpv6(ip: string): boolean {
  const trimmed = ip.trim();
  if (!trimmed.includes(':') || trimmed.length > 45) return false;
  return /^[0-9a-fA-F:]+$/.test(trimmed);
}

export function isValidIpRuleValue(type: IpRuleType, raw: string): boolean {
  const val = normalizeIpRuleValue(type, raw);
  if (!val) return false;
  if (type === 'ip') return isValidIpv4(val) || isValidIpv6(val);
  if (type === 'cidr') return CIDR_RE.test(val);
  if (type === 'country') return COUNTRY_CODE_RE.test(val);
  return val.length >= 2 && val.length <= SCHEMA_LIMITS.IP_RULE_VALUE_MAX;
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((p) => Number(p));
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

export function ipv4MatchesCidr(ip: string, cidr: string): boolean {
  if (!isValidIpv4(ip) || !CIDR_RE.test(cidr)) return false;
  const [network, prefixStr] = cidr.split('/');
  const prefix = parseInt(prefixStr, 10);
  if (prefix === 0) return true;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(network) & mask);
}

export function compilePublicSecurityPolicy(
  ownerId: string,
  rules: IpRuleRecord[],
): Omit<PublicSecurityPolicy, 'updatedAt'> {
  const blockedIps: string[] = [];
  const blockedCidrs: string[] = [];
  const blockedCountries: string[] = [];
  const blockedRegions: string[] = [];
  const allowedIps: string[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const val = normalizeIpRuleValue(rule.type, rule.value);
    if (!val) continue;
    if (rule.action === 'allow') {
      if (rule.type === 'ip' && !allowedIps.includes(val) && allowedIps.length < 100) {
        allowedIps.push(val);
      }
      continue;
    }
    if (rule.type === 'ip' && !blockedIps.includes(val) && blockedIps.length < 200) {
      blockedIps.push(val);
    } else if (rule.type === 'cidr' && !blockedCidrs.includes(val) && blockedCidrs.length < 100) {
      blockedCidrs.push(val);
    } else if (
      rule.type === 'country' &&
      !blockedCountries.includes(val) &&
      blockedCountries.length < 100
    ) {
      blockedCountries.push(val);
    } else if (
      rule.type === 'region' &&
      !blockedRegions.includes(val) &&
      blockedRegions.length < 100
    ) {
      blockedRegions.push(val);
    }
  }

  return {
    ownerId,
    blockedIps,
    blockedCidrs,
    blockedCountries,
    blockedRegions,
    allowedIps,
  };
}

export function evaluateAccessPolicy(
  geo: ClientGeoInfo,
  policy: Partial<PublicSecurityPolicy> | null | undefined,
): AccessEvaluation {
  if (!policy) return { blocked: false, reason: '' };
  const ip = geo.ip.trim();
  const allowedIps = policy.allowedIps ?? [];
  if (ip && allowedIps.includes(ip)) {
    return { blocked: false, reason: '' };
  }

  const blockedIps = policy.blockedIps ?? [];
  if (ip && blockedIps.includes(ip)) {
    return { blocked: true, reason: `IP bloqueado (${ip})` };
  }

  const blockedCidrs = policy.blockedCidrs ?? [];
  for (const cidr of blockedCidrs) {
    if (ip && ipv4MatchesCidr(ip, cidr)) {
      return { blocked: true, reason: `Faixa de IP bloqueada (${cidr})` };
    }
  }

  const cc = geo.countryCode.trim().toUpperCase();
  const blockedCountries = (policy.blockedCountries ?? []).map((c) => c.trim().toUpperCase());
  if (cc && blockedCountries.includes(cc)) {
    return {
      blocked: true,
      reason: `País bloqueado (${geo.country || cc})`,
    };
  }

  const regionLower = geo.region.trim().toLowerCase();
  const cityLower = geo.city.trim().toLowerCase();
  const blockedRegions = policy.blockedRegions ?? [];
  for (const rawRegion of blockedRegions) {
    const target = rawRegion.trim().toLowerCase();
    if (!target) continue;
    if (
      (regionLower && (regionLower === target || regionLower.includes(target))) ||
      (cityLower && cityLower === target)
    ) {
      return {
        blocked: true,
        reason: `Região bloqueada (${geo.region || rawRegion})`,
      };
    }
  }

  return { blocked: false, reason: '' };
}

function readRestStringList(
  fields: Record<string, FirestoreRestValue>,
  key: string,
): string[] {
  const values = fields[key]?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  return values
    .map((v) => (typeof v?.stringValue === 'string' ? v.stringValue.trim() : ''))
    .filter(Boolean);
}

export async function fetchPublicSecurityPolicy(
  ownerId: string,
): Promise<PublicSecurityPolicy | null> {
  const cleanOwner = ownerId.trim();
  if (!cleanOwner || !/^[a-zA-Z0-9_-]+$/.test(cleanOwner)) return null;
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId,
  )}/documents/publicSecurityPolicies/${encodeURIComponent(cleanOwner)}?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as FirestoreRestDoc;
    const f = json.fields;
    if (!f) return null;
    return {
      ownerId: cleanOwner,
      blockedIps: readRestStringList(f, 'blockedIps'),
      blockedCidrs: readRestStringList(f, 'blockedCidrs'),
      blockedCountries: readRestStringList(f, 'blockedCountries'),
      blockedRegions: readRestStringList(f, 'blockedRegions'),
      allowedIps: readRestStringList(f, 'allowedIps'),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPublicOfferFromFirestore(ownerId: string): Promise<{
  ownerId: string;
  appName: string;
  accentColor: string;
  supportContact: string;
  pixEnabled: boolean;
  pixPlanTitle: string;
  pixMonthlyPriceCents: number;
  pixMonthlyDays: number;
  pixApiBaseUrl: string;
  firstAccessBackdropUrl: string;
  christianThemeEnabled: boolean;
} | null> {
  const cleanOwner = ownerId.trim();
  if (!cleanOwner || !/^[a-zA-Z0-9_-]+$/.test(cleanOwner)) return null;
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId,
  )}/documents/publicPixOffers/${encodeURIComponent(cleanOwner)}?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      fields?: Record<
        string,
        { stringValue?: string; booleanValue?: boolean; integerValue?: string | number }
      >;
    };
    const f = json.fields;
    if (!f) return null;
    const rawPrice = f.pixMonthlyPriceCents?.integerValue;
    const rawDays = f.pixMonthlyDays?.integerValue;
    return {
      ownerId: cleanOwner,
      appName: f.appName?.stringValue ?? 'VeloPlayer',
      accentColor: f.accentColor?.stringValue ?? 'amber',
      supportContact: f.supportContact?.stringValue ?? '',
      pixEnabled: Boolean(f.pixEnabled?.booleanValue),
      pixPlanTitle: f.pixPlanTitle?.stringValue ?? 'Pacote Mensal',
      pixMonthlyPriceCents:
        typeof rawPrice === 'number'
          ? Math.trunc(rawPrice)
          : parseInt(String(rawPrice ?? '3000'), 10) || 3000,
      pixMonthlyDays:
        typeof rawDays === 'number'
          ? Math.trunc(rawDays)
          : parseInt(String(rawDays ?? '30'), 10) || 30,
      pixApiBaseUrl: f.pixApiBaseUrl?.stringValue ?? '',
      firstAccessBackdropUrl: f.firstAccessBackdropUrl?.stringValue ?? '',
      christianThemeEnabled: Boolean(f.christianThemeEnabled?.booleanValue),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchClientGeoInfo(): Promise<ClientGeoInfo> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch('https://ipwho.is/', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('geo unavailable');
    const data = (await res.json()) as {
      success?: boolean;
      ip?: string;
      country?: string;
      country_code?: string;
      region?: string;
      region_code?: string;
      city?: string;
      connection?: { isp?: string; org?: string };
    };
    if (data.success === false || !data.ip) throw new Error('geo empty');
    const regionText = [data.region, data.region_code]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .join(' / ');
    return {
      ip: String(data.ip).trim().slice(0, 64),
      country: String(data.country ?? '').trim().slice(0, 64),
      countryCode: String(data.country_code ?? '').trim().toUpperCase().slice(0, 8),
      region: regionText.slice(0, 80),
      city: String(data.city ?? '').trim().slice(0, 80),
      isp: String(data.connection?.isp || data.connection?.org || '').trim().slice(0, 120),
    };
  } catch {
    return {
      ip: 'desconhecido',
      country: '',
      countryCode: '',
      region: '',
      city: '',
      isp: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

function makeAccessLogId(macAddress: string): string {
  const compact = macAddress.replace(/[^0-9A-F]/gi, '').toUpperCase().slice(0, 12) || 'MAC';
  const rand = Math.random().toString(36).slice(2, 8);
  return `acc_${compact}_${Date.now().toString(36)}_${rand}`;
}

export async function recordMacAccessLog(params: {
  ownerId: string;
  macAddress: string;
  deviceKey: string;
  geo: ClientGeoInfo;
  evaluation: AccessEvaluation;
  appVersion: string;
  platform: 'android' | 'web';
  force?: boolean;
}): Promise<boolean> {
  const ownerId = params.ownerId.trim();
  const macAddress = params.macAddress.trim().toUpperCase();
  if (!ownerId || !/^[a-zA-Z0-9_-]+$/.test(ownerId)) return false;
  if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(macAddress)) return false;

  const sig = `${ownerId}|${macAddress}|${params.geo.ip}|${params.evaluation.blocked ? '1' : '0'}`;
  if (!params.force && typeof window !== 'undefined') {
    try {
      const prev = window.sessionStorage.getItem(ACCESS_LOG_SESSION_KEY);
      if (prev === sig) return true;
    } catch {
      // ignore storage errors
    }
  }

  const logId = makeAccessLogId(macAddress);
  const dbPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}`;
  const docName = `${dbPath}/documents/deviceAccessLogs/${logId}`;
  const endpoint = `https://firestore.googleapis.com/v1/${dbPath}/documents:commit?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: docName,
              fields: {
                ownerId: { stringValue: ownerId },
                macAddress: { stringValue: macAddress },
                deviceKeyPrefix: { stringValue: params.deviceKey.trim().slice(0, 12) },
                ip: { stringValue: (params.geo.ip || 'desconhecido').slice(0, 64) },
                country: { stringValue: (params.geo.country || '').slice(0, 64) },
                countryCode: { stringValue: (params.geo.countryCode || '').slice(0, 8) },
                region: { stringValue: (params.geo.region || '').slice(0, 80) },
                city: { stringValue: (params.geo.city || '').slice(0, 80) },
                isp: { stringValue: (params.geo.isp || '').slice(0, 120) },
                action: { stringValue: params.evaluation.blocked ? 'blocked' : 'allowed' },
                blockReason: {
                  stringValue: (params.evaluation.reason || '').slice(
                    0,
                    SCHEMA_LIMITS.ACCESS_REASON_MAX,
                  ),
                },
                appVersion: { stringValue: (params.appVersion || '1.0.0').slice(0, 32) },
                platform: { stringValue: params.platform },
              },
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
    });
    if (res.ok && typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem(ACCESS_LOG_SESSION_KEY, sig);
      } catch {
        // ignore storage errors
      }
    }
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface DeviceIpBindingMatch {
  macAddress: string;
  deviceKey: string;
  lookupHash: string;
  ownerId: string;
}

export function isRecoverablePublicIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean || clean === 'desconhecido') return false;
  if (isValidIpv4(clean)) {
    const parts = clean.split('.').map((p) => Number(p));
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return false;
    if (parts[0] === 169 && parts[1] === 254) return false;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return false;
    if (parts[0] === 192 && parts[1] === 168) return false;
    return true;
  }
  if (isValidIpv6(clean)) {
    if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
      return false;
    }
    return true;
  }
  return false;
}

export async function bindDeviceIpToIdentity(params: {
  ip: string;
  ownerId: string;
  macAddress: string;
  deviceKey: string;
  lookupHash?: string;
}): Promise<boolean> {
  const cleanIp = params.ip.trim();
  const cleanOwner = params.ownerId.trim();
  const normalizedMac = normalizeMacInput(params.macAddress);
  const normalizedKey = params.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');

  if (!isRecoverablePublicIp(cleanIp)) return false;
  if (!cleanOwner || !/^[a-zA-Z0-9_-]+$/.test(cleanOwner)) return false;
  if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(normalizedMac)) return false;
  if (normalizedKey.length < 4 || normalizedKey.length > 20) return false;

  const ipHash = await computeIpLookupHash(cleanIp);
  const lookupHash =
    params.lookupHash && /^[0-9a-f]{64}$/.test(params.lookupHash)
      ? params.lookupHash
      : await computeDeviceLookupHash(normalizedMac, normalizedKey);

  const dbPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}`;
  const docName = `${dbPath}/documents/deviceIpBindings/${ipHash}`;
  const endpoint = `https://firestore.googleapis.com/v1/${dbPath}/documents:commit?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: docName,
              fields: {
                macAddress: { stringValue: normalizedMac },
                deviceKey: { stringValue: normalizedKey },
                lookupHash: { stringValue: lookupHash },
                ownerId: { stringValue: cleanOwner },
              },
            },
            updateTransforms: [
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
    });
    if (res.ok) return true;
  } catch {
    // Fallback to Web SDK below
  } finally {
    clearTimeout(timer);
  }

  try {
    await setDoc(doc(db, 'deviceIpBindings', ipHash), {
      macAddress: normalizedMac,
      deviceKey: normalizedKey,
      lookupHash,
      ownerId: cleanOwner,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function fetchDeviceIdentityByIp(ip: string): Promise<DeviceIpBindingMatch | null> {
  const cleanIp = ip.trim();
  if (!isRecoverablePublicIp(cleanIp)) return null;

  const ipHash = await computeIpLookupHash(cleanIp);
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId,
  )}/documents/deviceIpBindings/${encodeURIComponent(ipHash)}?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as FirestoreRestDoc;
    const f = json.fields;
    if (!f) return null;

    const macAddress = normalizeMacInput(f.macAddress?.stringValue ?? '');
    const deviceKey = (f.deviceKey?.stringValue ?? '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    const lookupHash = (f.lookupHash?.stringValue ?? '').trim().toLowerCase();
    const ownerId = (f.ownerId?.stringValue ?? '').trim();

    if (
      !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(macAddress) ||
      deviceKey.length < 4 ||
      deviceKey.length > 20 ||
      !/^[0-9a-f]{64}$/.test(lookupHash) ||
      !/^[a-zA-Z0-9_-]+$/.test(ownerId)
    ) {
      return null;
    }

    return { macAddress, deviceKey, lookupHash, ownerId };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
