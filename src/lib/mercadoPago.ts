import { auth } from './firebase';

export const DEFAULT_NATIVE_API_BASE =
  'https://ais-pre-2w5is5refvtltq3tou34ae-862320711934.us-east1.run.app';
const API_BASE_OVERRIDE_KEY = 'vp_api_base_url_v1';
const ENV_API_BASE = String(import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export function isNativeCapacitorOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const origin = window.location.origin.toLowerCase();
  return (
    origin === 'capacitor://localhost' ||
    origin === 'https://localhost' ||
    origin === 'http://localhost'
  );
}

export function isPrivatePreviewHost(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase().startsWith('ais-dev-');
  } catch {
    return false;
  }
}

export function sanitizeApiBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.length > 300 || /\s/.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return '';
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function normalizePublicApiBase(raw: string): string {
  const clean = sanitizeApiBaseUrl(raw);
  if (!clean || isPrivatePreviewHost(clean)) return DEFAULT_NATIVE_API_BASE;
  return clean;
}

export function getSavedApiBaseOverride(): string {
  if (typeof window === 'undefined') return '';
  try {
    return sanitizeApiBaseUrl(window.localStorage.getItem(API_BASE_OVERRIDE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function saveApiBaseOverride(raw: string): { ok: boolean; value: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(API_BASE_OVERRIDE_KEY);
      } catch {
        // ignore storage errors
      }
    }
    return { ok: true, value: '' };
  }
  const clean = sanitizeApiBaseUrl(trimmed);
  if (!clean) {
    return {
      ok: false,
      value: '',
      error: 'Informe uma URL HTTPS válida (ex: https://seu-servidor.com), sem espaços ou caminho.',
    };
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(API_BASE_OVERRIDE_KEY, clean);
    } catch {
      return {
        ok: false,
        value: '',
        error: 'Não foi possível salvar o endereço do servidor neste dispositivo.',
      };
    }
  }
  return { ok: true, value: clean };
}

export function getEffectiveAdminApiBase(): string {
  const override = getSavedApiBaseOverride();
  if (override) return override;
  const envClean = sanitizeApiBaseUrl(ENV_API_BASE);
  if (envClean) return envClean;
  return isNativeCapacitorOrigin() ? DEFAULT_NATIVE_API_BASE : '';
}

function apiUrl(path: string): string {
  const base = getEffectiveAdminApiBase();
  return base ? `${base}${path}` : path;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Faça login no painel para acessar o PIX automático.');
  }
  const idToken = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

async function postJson<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const headers = await getAuthHeaders();
  const base = getEffectiveAdminApiBase();
  const targetLabel =
    base || (typeof window !== 'undefined' ? window.location.origin : 'servidor local');
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method: 'POST',
      headers,
      cache: 'no-store',
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(
      `Não foi possível conectar ao servidor PIX (${targetLabel}). O servidor está offline, não publicado ou bloqueado pela rede.`,
    );
  }

  const rawText = await response.text();
  let parsed: Record<string, unknown> = {};
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new Error(
        `O servidor de pagamentos não está disponível em ${targetLabel}. Publique o servidor ou ajuste o endereço em Credenciais & Pacote.`,
      );
    }
  }

  if (!response.ok) {
    const errMsg =
      typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : response.status === 404 || response.status === 502 || response.status === 503
          ? `Servidor de pagamentos indisponível em ${targetLabel} (HTTP ${response.status}). Publique o painel ou verifique o endereço.`
          : `Falha na comunicação com o servidor (HTTP ${response.status}).`;
    throw new Error(errMsg);
  }

  return parsed as T;
}

export interface MercadoPagoAccountInfo {
  ok: boolean;
  accountId: string;
  nickname: string;
  email: string;
  siteId: string;
}

export interface MercadoPagoPixCreateResponse {
  mpPaymentId: string;
  status: string;
  statusDetail: string;
  transactionAmount: number;
  qrCode: string;
  qrCodeBase64: string;
  ticketUrl: string;
  expiresAt: string;
  dateApproved: string;
}

export interface MercadoPagoPixStatusResponse {
  mpPaymentId: string;
  status: string;
  statusDetail: string;
  dateApproved: string;
  transactionAmount: number;
  externalReference: string;
}

export async function testMercadoPagoToken(accessToken: string): Promise<MercadoPagoAccountInfo> {
  return postJson<MercadoPagoAccountInfo>('/api/mercadopago/test-token', { accessToken });
}

export async function createMercadoPagoPix(params: {
  accessToken: string;
  amount: number;
  description: string;
  payerEmail: string;
  payerName?: string;
  payerCpf?: string;
  externalReference: string;
  idempotencyKey: string;
  expiresInMinutes?: number;
}): Promise<MercadoPagoPixCreateResponse> {
  return postJson<MercadoPagoPixCreateResponse>('/api/mercadopago/pix', params);
}

export async function fetchMercadoPagoPaymentStatus(
  accessToken: string,
  mpPaymentId: string,
): Promise<MercadoPagoPixStatusResponse> {
  return postJson<MercadoPagoPixStatusResponse>('/api/mercadopago/status', {
    accessToken,
    mpPaymentId,
  });
}

export async function cancelMercadoPagoPayment(
  accessToken: string,
  mpPaymentId: string,
): Promise<{ mpPaymentId: string; status: string }> {
  return postJson<{ mpPaymentId: string; status: string }>('/api/mercadopago/cancel', {
    accessToken,
    mpPaymentId,
  });
}

export async function syncMercadoPagoVaultToken(
  accessToken: string,
  enabled: boolean,
): Promise<void> {
  try {
    await postJson<{ ok: boolean; active: boolean }>('/api/mercadopago/sync-vault', {
      accessToken,
      enabled,
    });
  } catch {
    // Non-fatal on static admin APK builds without backend URL
  }
}

export interface ClientPixOfferResponse {
  enabled: boolean;
  ready: boolean;
  ownerId?: string;
  appName?: string;
  accentColor?: string;
  supportContact?: string;
  planTitle?: string;
  monthlyPriceCents?: number;
  monthlyDays?: number;
  firstAccessBackdropUrl?: string;
  christianThemeEnabled?: boolean;
}

export interface ClientSelfPixCreateResponse {
  mpPaymentId: string;
  planTitle: string;
  amountCents: number;
  daysToAdd: number;
  qrCode: string;
  qrCodeBase64: string;
  ticketUrl: string;
  expiresAtIso: string;
  status: string;
  isNewDevice?: boolean;
}

export interface ClientSelfPixStatusResponse {
  mpPaymentId: string;
  status: string;
  dateApproved: string;
  daysToAdd: number;
  newExpiresAt: string;
  receiptSig: string;
  isNewDevice?: boolean;
}

function resolveClientApiUrl(configuredBase: string, path: string): string {
  const cleanConfigured = sanitizeApiBaseUrl(configuredBase);
  const publicConfigured =
    cleanConfigured && !isPrivatePreviewHost(cleanConfigured) ? cleanConfigured : '';
  const cleanEnv = sanitizeApiBaseUrl(ENV_API_BASE);
  const publicEnv = cleanEnv && !isPrivatePreviewHost(cleanEnv) ? cleanEnv : '';
  const fallback = isNativeCapacitorOrigin() ? DEFAULT_NATIVE_API_BASE : '';
  const cleanBase = publicConfigured || publicEnv || fallback;
  return cleanBase ? `${cleanBase}${path}` : path;
}

export async function fetchClientPixOffer(
  apiBaseUrl = '',
  ownerId = '',
): Promise<ClientPixOfferResponse | null> {
  const suffix = ownerId ? `?owner=${encodeURIComponent(ownerId)}` : '';
  try {
    const response = await fetch(resolveClientApiUrl(apiBaseUrl, `/api/client/pix/offer${suffix}`), {
      method: 'GET',
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const raw = await response.text();
    if (!raw) return null;
    return JSON.parse(raw) as ClientPixOfferResponse;
  } catch {
    return null;
  }
}

async function postClientJson<T>(
  configuredBase: string,
  path: string,
  payload: Record<string, unknown>,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(resolveClientApiUrl(configuredBase, path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(
      'Servidor de pagamentos PIX offline ou inacessível no momento. Peça ao administrador para publicar o servidor ou verificar o endereço configurado.',
    );
  }
  const raw = await response.text();
  let parsed: Record<string, unknown> = {};
  if (raw) {
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new Error(
        'Não foi possível conectar ao servidor de pagamentos PIX. Peça ao administrador para verificar a configuração.',
      );
    }
  }
  if (!response.ok) {
    const msg =
      typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : response.status === 404 || response.status === 502 || response.status === 503
          ? `Servidor PIX indisponível no momento (HTTP ${response.status}). Peça ao administrador para verificar se o servidor está publicado.`
          : `Falha ao comunicar com o servidor PIX (HTTP ${response.status}).`;
    throw new Error(msg);
  }
  return parsed as T;
}

export async function createClientSelfServicePix(
  apiBaseUrl: string,
  params: {
    macAddress: string;
    deviceKey: string;
    months: number;
    payerEmail?: string;
    clientName?: string;
    payerCpf?: string;
    ownerId?: string;
  },
): Promise<ClientSelfPixCreateResponse> {
  return postClientJson<ClientSelfPixCreateResponse>(apiBaseUrl, '/api/client/pix/create', params);
}

export async function fetchClientSelfServicePixStatus(
  apiBaseUrl: string,
  params: { macAddress: string; deviceKey: string; mpPaymentId: string; ownerId?: string },
): Promise<ClientSelfPixStatusResponse> {
  return postClientJson<ClientSelfPixStatusResponse>(apiBaseUrl, '/api/client/pix/status', params);
}

export function formatCurrencyBrl(cents: number): string {
  const value = (Number.isFinite(cents) ? cents : 0) / 100;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function parseBrlToCents(input: string): number {
  const cleaned = input.trim().replace(/[R$\s]/gi, '');
  if (!cleaned) return 0;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100);
}

export function isValidBase64Image(value: string): boolean {
  if (!value || value.length < 32 || value.length > 30000) return false;
  return /^[A-Za-z0-9+/=]+$/.test(value);
}

export function buildPixQrDataUrl(base64: string): string {
  const compact = base64.replace(/\s+/g, '');
  if (!isValidBase64Image(compact)) return '';
  return `data:image/png;base64,${compact}`;
}
