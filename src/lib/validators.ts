import { SCHEMA_LIMITS, SCHEMA_PATTERNS, type ClientDevice } from '../types';

export function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || !SCHEMA_PATTERNS.HTTP_URL.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidBackdropUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '') return true;
  if (trimmed.length > SCHEMA_LIMITS.BACKDROP_URL_MAX) return false;
  return SCHEMA_PATTERNS.SAFE_ASSET_PATH.test(trimmed) || isValidHttpUrl(trimmed);
}

export function isValidOptionalHttpUrl(value: string, maxLen: number): boolean {
  const trimmed = value.trim();
  if (trimmed === '') return true;
  if (trimmed.length > maxLen) return false;
  return isValidHttpUrl(trimmed);
}

export function isValidOptionalHttpsUrl(value: string, maxLen: number): boolean {
  const trimmed = value.trim();
  if (trimmed === '') return true;
  if (trimmed.length > maxLen) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildGlobalM3uUrl(
  dnsUrl: string,
  username: string,
  password: string,
  output: 'm3u8' | 'ts' = 'm3u8',
): string {
  const cleanDns = dnsUrl.trim().replace(/\/+$/, '');
  const cleanUser = username.trim();
  const cleanPass = password.trim();
  if (!cleanDns || !cleanUser || !cleanPass) return '';
  if (!isValidHttpUrl(cleanDns)) return '';
  const fmt = output === 'ts' ? 'ts' : 'm3u8';
  let baseUrl = cleanDns;
  if (/\/get\.php/i.test(cleanDns)) {
    try {
      baseUrl = new URL(cleanDns).origin;
    } catch {
      return cleanDns;
    }
  }
  return `${baseUrl}/get.php?username=${encodeURIComponent(cleanUser)}&password=${encodeURIComponent(cleanPass)}&type=m3u_plus&output=${fmt}`;
}

export function normalizeMacInput(raw: string): string {
  const hex = raw.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 12);
  const parts = hex.match(/.{1,2}/g) ?? [];
  return parts.join(':');
}

export function generateMacAddress(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[0] = (bytes[0] & 0xfc) | 0x02;
  return Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(':');
}

export function generateDeviceKey(): string {
  const digits = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(digits);
  } else {
    for (let i = 0; i < 6; i++) digits[i] = Math.floor(Math.random() * 10);
  }
  const code = Array.from(digits)
    .map((n) => (n % 10).toString())
    .join('');
  return `${code.slice(0, 3)}-${code.slice(3, 6)}`;
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIso(baseIso: string, days: number): string {
  const safeBase = SCHEMA_PATTERNS.DATE_ISO.test(baseIso) ? baseIso : getTodayIso();
  const [y, m, d] = safeBase.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  const ny = date.getUTCFullYear();
  const nm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(date.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function daysUntilIso(isoDate: string): number {
  const today = getTodayIso();
  const [ty, tm, td] = today.split('-').map(Number);
  const [ey, em, ed] = isoDate.split('-').map(Number);
  const tUtc = Date.UTC(ty, tm - 1, td);
  const eUtc = Date.UTC(ey, em - 1, ed);
  return Math.round((eUtc - tUtc) / (1000 * 60 * 60 * 24));
}

export function formatIsoPtBr(isoDate: string): string {
  if (!SCHEMA_PATTERNS.DATE_ISO.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export type ComputedDeviceState = 'active' | 'expiring' | 'expired' | 'suspended';

export function getDeviceState(device: Pick<ClientDevice, 'status' | 'expiresAt'>): ComputedDeviceState {
  if (device.status === 'suspended') return 'suspended';
  const remaining = daysUntilIso(device.expiresAt);
  if (remaining < 0) return 'expired';
  if (remaining <= 7) return 'expiring';
  return 'active';
}

export function generateDocId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'item';
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${cleanPrefix}_${Date.now().toString(36)}_${rand}`;
}

export function sanitizeQuotaMessage(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes('Quota exceeded')) {
    return 'Cota diária do Firestore atingida. Aguarde a renovação à meia-noite (horário do Pacífico).';
  }
  if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return 'Permissão negada pelo Firestore. Verifique se sua conta possui e-mail verificado.';
  }
  return 'Não foi possível concluir a operação. Tente novamente.';
}
