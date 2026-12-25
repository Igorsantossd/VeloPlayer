import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const MP_API_BASE = 'https://api.mercadopago.com';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
    return {
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
      firestoreDatabaseId:
        typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()
          ? parsed.firestoreDatabaseId.trim()
          : '(default)',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
    };
  } catch {
    return { projectId: '', firestoreDatabaseId: '(default)', apiKey: '' };
  }
}

const FIREBASE_CONFIG = loadFirebaseConfig();
const FIREBASE_PROJECT_ID = FIREBASE_CONFIG.projectId;
const RECEIPT_SIGNING_SECRET =
  (process.env.PIX_RECEIPT_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const STREAM_TOKEN_SECRET =
  (process.env.STREAM_TOKEN_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

// In-memory server vault mapping admin UID -> Mercado Pago Access Token (never persisted to disk or sent to clients)
const ownerTokenVault = new Map<string, { accessToken: string; updatedAtMs: number }>();
let defaultOfferOwnerId = (process.env.PIX_OWNER_ID || '').trim();
const clientPixRateLimit = new Map<string, number[]>();
const streamTokenRateLimit = new Map<string, number[]>();
const ALLOWED_CLIENT_MONTHS = new Set([1, 2, 3, 6, 12]);
const MAX_PLAYLIST_PROXY_BYTES = 2 * 1024 * 1024;

function setVaultToken(ownerId: string, token: string, enabled: boolean): void {
  if (!ownerId) return;
  if (!enabled || !token) {
    ownerTokenVault.delete(ownerId);
    if (defaultOfferOwnerId === ownerId && !(process.env.PIX_OWNER_ID || '').trim()) {
      const next = ownerTokenVault.keys().next().value;
      defaultOfferOwnerId = next || '';
    }
    return;
  }
  if (ownerTokenVault.size >= 500 && !ownerTokenVault.has(ownerId)) {
    const oldest = ownerTokenVault.keys().next().value;
    if (oldest) ownerTokenVault.delete(oldest);
  }
  ownerTokenVault.set(ownerId, { accessToken: token, updatedAtMs: Date.now() });
  defaultOfferOwnerId = ownerId;
}

function resolveDefaultOfferOwnerId(requestedOwnerId?: string): string {
  const cleanReq = (requestedOwnerId || '').trim();
  if (cleanReq && /^[a-zA-Z0-9_\-]{1,128}$/.test(cleanReq)) {
    return cleanReq;
  }
  if (defaultOfferOwnerId) return defaultOfferOwnerId;
  const envOwner = (process.env.PIX_OWNER_ID || '').trim();
  if (envOwner && /^[a-zA-Z0-9_\-]{1,128}$/.test(envOwner)) return envOwner;
  return ownerTokenVault.keys().next().value || '';
}

function resolveServerTokenForOwner(ownerId: string): string {
  const cached = ownerTokenVault.get(ownerId)?.accessToken;
  if (cached) return cached;
  return sanitizeAccessToken('');
}

function formatMpExpirationIso(minutesFromNow: number): string {
  const target = new Date(Date.now() + minutesFromNow * 60 * 1000);
  return target.toISOString().replace(/\.\d{3}Z$/, '.000+00:00');
}

function buildMpPayerPayload(input: {
  email: string;
  payerName?: unknown;
  payerCpf?: unknown;
}): Record<string, unknown> {
  const payer: Record<string, unknown> = { email: input.email };
  if (typeof input.payerName === 'string') {
    const cleanedName = input.payerName.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (cleanedName) {
      const parts = cleanedName.split(' ');
      payer.first_name = parts[0].slice(0, 40);
      if (parts.length > 1) {
        payer.last_name = parts.slice(1).join(' ').slice(0, 40);
      }
    }
  }
  if (typeof input.payerCpf === 'string') {
    const digits = input.payerCpf.replace(/\D/g, '');
    if (digits.length === 11) {
      payer.identification = { type: 'CPF', number: digits };
    } else if (digits.length === 14) {
      payer.identification = { type: 'CNPJ', number: digits };
    }
  }
  return payer;
}

function checkClientPixRateLimit(lookupHash: string): boolean {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const recent = (clientPixRateLimit.get(lookupHash) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 5) {
    clientPixRateLimit.set(lookupHash, recent);
    return false;
  }
  recent.push(now);
  if (clientPixRateLimit.size >= 1000 && !clientPixRateLimit.has(lookupHash)) {
    const oldest = clientPixRateLimit.keys().next().value;
    if (oldest) clientPixRateLimit.delete(oldest);
  }
  clientPixRateLimit.set(lookupHash, recent);
  return true;
}

function computeLookupHashServer(macAddress: string, deviceKey: string): string {
  const mac = macAddress.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
  const key = deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return crypto.createHash('sha256').update(`${mac}:${key}`, 'utf8').digest('hex');
}

function addDaysToIsoUtc(baseIso: string, days: number): string {
  const today = new Date().toISOString().slice(0, 10);
  const safeBase = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(baseIso) && baseIso > today ? baseIso : today;
  const [y, m, d] = safeBase.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

interface FirestoreDeviceConfigView {
  ownerId: string;
  appName: string;
  status: string;
  expiresAt: string;
  pixEnabled: boolean;
  pixPlanTitle: string;
  pixMonthlyPriceCents: number;
  pixMonthlyDays: number;
  streamProxyEnabled: boolean;
  streamTokenTtlMinutes: number;
}

async function fetchPublicDeviceConfig(lookupHash: string): Promise<FirestoreDeviceConfigView | null> {
  if (!FIREBASE_CONFIG.projectId || !FIREBASE_CONFIG.apiKey) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_CONFIG.projectId,
  )}/databases/${encodeURIComponent(
    FIREBASE_CONFIG.firestoreDatabaseId,
  )}/documents/deviceConfigs/${encodeURIComponent(lookupHash)}?key=${encodeURIComponent(
    FIREBASE_CONFIG.apiKey,
  )}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) return null;
  const json = (await resp.json().catch(() => null)) as {
    fields?: Record<string, { stringValue?: string; booleanValue?: boolean; integerValue?: string | number }>;
  } | null;
  const f = json?.fields;
  if (!f) return null;
  const str = (k: string, fb = '') => (typeof f[k]?.stringValue === 'string' ? f[k].stringValue! : fb);
  const bool = (k: string) => f[k]?.booleanValue === true;
  const num = (k: string, fb: number) => {
    const raw = f[k]?.integerValue;
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return parseInt(raw.trim(), 10);
    return fb;
  };
  return {
    ownerId: str('ownerId'),
    appName: str('appName', 'VeloPlayer'),
    status: str('status', 'active'),
    expiresAt: str('expiresAt'),
    pixEnabled: bool('pixEnabled'),
    pixPlanTitle: str('pixPlanTitle', 'Pacote Mensal'),
    pixMonthlyPriceCents: num('pixMonthlyPriceCents', 3000),
    pixMonthlyDays: num('pixMonthlyDays', 30),
    streamProxyEnabled: bool('streamProxyEnabled'),
    streamTokenTtlMinutes: Math.max(10, Math.min(720, num('streamTokenTtlMinutes', 120))),
  };
}

interface FirestorePublicPixOfferView {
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
}

async function fetchPublicPixOffer(ownerId: string): Promise<FirestorePublicPixOfferView | null> {
  if (!ownerId || !FIREBASE_CONFIG.projectId || !FIREBASE_CONFIG.apiKey) return null;
  if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(ownerId)) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_CONFIG.projectId,
  )}/databases/${encodeURIComponent(
    FIREBASE_CONFIG.firestoreDatabaseId,
  )}/documents/publicPixOffers/${encodeURIComponent(ownerId)}?key=${encodeURIComponent(
    FIREBASE_CONFIG.apiKey,
  )}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) return null;
  const json = (await resp.json().catch(() => null)) as {
    fields?: Record<string, { stringValue?: string; booleanValue?: boolean; integerValue?: string | number }>;
  } | null;
  const f = json?.fields;
  if (!f) return null;
  const str = (k: string, fb = '') => (typeof f[k]?.stringValue === 'string' ? f[k].stringValue! : fb);
  const bool = (k: string) => f[k]?.booleanValue === true;
  const num = (k: string, fb: number) => {
    const raw = f[k]?.integerValue;
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return parseInt(raw.trim(), 10);
    return fb;
  };
  return {
    ownerId: str('ownerId', ownerId),
    appName: str('appName', 'VeloPlayer'),
    accentColor: str('accentColor', 'amber'),
    supportContact: str('supportContact'),
    pixEnabled: bool('pixEnabled'),
    pixPlanTitle: str('pixPlanTitle', 'Pacote Mensal'),
    pixMonthlyPriceCents: num('pixMonthlyPriceCents', 3000),
    pixMonthlyDays: num('pixMonthlyDays', 30),
    pixApiBaseUrl: str('pixApiBaseUrl'),
    firstAccessBackdropUrl: str('firstAccessBackdropUrl'),
    christianThemeEnabled: bool('christianThemeEnabled'),
  };
}

async function writePendingClientPixRequestToFirestore(
  lookupHash: string,
  record: {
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
    expiresAtIso: string;
  },
): Promise<void> {
  if (!FIREBASE_CONFIG.projectId || !FIREBASE_CONFIG.apiKey) return;
  const dbPath = `projects/${FIREBASE_CONFIG.projectId}/databases/${FIREBASE_CONFIG.firestoreDatabaseId}`;
  const docName = `${dbPath}/documents/clientPixRequests/${lookupHash}`;
  const endpoint = `https://firestore.googleapis.com/v1/${dbPath}/documents:commit?key=${encodeURIComponent(
    FIREBASE_CONFIG.apiKey,
  )}`;
  const fields: Record<string, unknown> = {
    ownerId: { stringValue: record.ownerId },
    macAddress: { stringValue: record.macAddress },
    mpPaymentId: { stringValue: record.mpPaymentId },
    planTitle: { stringValue: record.planTitle.slice(0, 80) },
    amountCents: { integerValue: String(record.amountCents) },
    daysToAdd: { integerValue: String(record.daysToAdd) },
    payerEmail: { stringValue: record.payerEmail.slice(0, 160) },
    qrCode: { stringValue: record.qrCode.slice(0, 2000) },
    qrCodeBase64: { stringValue: record.qrCodeBase64.slice(0, 30000) },
    ticketUrl: { stringValue: record.ticketUrl.slice(0, 500) },
    status: { stringValue: 'pending' },
    expiresAtIso: { stringValue: record.expiresAtIso.slice(0, 40) },
    approvedAtIso: { stringValue: '' },
    processedByAdmin: { booleanValue: false },
  };
  if (record.deviceKey) {
    fields.deviceKey = { stringValue: record.deviceKey.slice(0, 20) };
  }
  if (record.clientName) {
    fields.clientName = { stringValue: record.clientName.slice(0, 80) };
  }
  if (record.isNewDevice === true) {
    fields.isNewDevice = { booleanValue: true };
  }

  await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields,
          },
          updateTransforms: [
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => {
    // Non-fatal: client still receives QR code and polls /api/client/pix/status
  });
}

function signClientReceipt(lookupHash: string, mpPaymentId: string, newExpiresAt: string): string {
  const payload = `${lookupHash}|${mpPaymentId}|${newExpiresAt}`;
  return crypto.createHmac('sha256', RECEIPT_SIGNING_SECRET).update(payload).digest('hex');
}

function isBlockedIpAddress(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;
  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isBlockedIpAddress(mapped);
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL | null> {
  if (!rawUrl || rawUrl.length > 2000) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const hostname = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    return null;
  }
  if (net.isIP(hostname) !== 0) {
    return isBlockedIpAddress(hostname) ? null : parsed;
  }
  try {
    const resolved = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!resolved.length) return null;
    for (const entry of resolved) {
      if (isBlockedIpAddress(entry.address)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function safeFetchWithRedirects(
  rawUrl: string,
  options: { method: 'GET' | 'HEAD'; headers?: Record<string, string>; timeoutMs?: number },
  maxRedirects = 5,
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    if (!safeUrl) {
      throw new Error('BLOCKED_URL');
    }
    const resp = await fetch(safeUrl.toString(), {
      method: options.method,
      headers: options.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 12000),
    });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location || hop === maxRedirects) {
        return { response: resp, finalUrl: safeUrl.toString() };
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }
    return { response: resp, finalUrl: safeUrl.toString() };
  }
  throw new Error('TOO_MANY_REDIRECTS');
}

interface StreamTokenPayload {
  h: string;
  u: string;
  e: number;
}

function signStreamToken(lookupHash: string, targetUrl: string, expMs: number): string {
  const payloadJson = JSON.stringify({ h: lookupHash, u: targetUrl, e: expMs } satisfies StreamTokenPayload);
  const payloadB64 = Buffer.from(payloadJson, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', STREAM_TOKEN_SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyStreamToken(token: string): StreamTokenPayload | null {
  if (!token || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expected = crypto.createHmac('sha256', STREAM_TOKEN_SECRET).update(payloadB64).digest('base64url');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sigB64, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<StreamTokenPayload>;
    if (typeof parsed.h !== 'string' || !/^[a-f0-9]{64}$/.test(parsed.h)) return null;
    if (typeof parsed.u !== 'string' || !/^https?:\/\//i.test(parsed.u)) return null;
    if (typeof parsed.e !== 'number' || !Number.isFinite(parsed.e) || parsed.e <= Date.now()) return null;
    return { h: parsed.h, u: parsed.u, e: parsed.e };
  } catch {
    return null;
  }
}

function checkStreamTokenRateLimit(lookupHash: string): boolean {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const recent = (streamTokenRateLimit.get(lookupHash) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 60) {
    streamTokenRateLimit.set(lookupHash, recent);
    return false;
  }
  recent.push(now);
  if (streamTokenRateLimit.size >= 2000 && !streamTokenRateLimit.has(lookupHash)) {
    const oldest = streamTokenRateLimit.keys().next().value;
    if (oldest) streamTokenRateLimit.delete(oldest);
  }
  streamTokenRateLimit.set(lookupHash, recent);
  return true;
}

function rewriteHlsPlaylistWithSignedProxy(
  playlistText: string,
  baseUrl: string,
  lookupHash: string,
  expMs: number,
  proxyBasePath: string,
): string {
  const resolveSigned = (rawRef: string): string => {
    try {
      const abs = new URL(rawRef, baseUrl).toString();
      if (!/^https?:\/\//i.test(abs)) return rawRef;
      const tok = signStreamToken(lookupHash, abs, expMs);
      return `${proxyBasePath}?token=${encodeURIComponent(tok)}`;
    } catch {
      return rawRef;
    }
  };
  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/gi, (_match, uri: string) => {
          return `URI="${resolveSigned(uri)}"`;
        });
      }
      return resolveSigned(trimmed);
    })
    .join('\n');
}

interface JwkKey {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
  alg?: string;
}

let cachedJwks: { keys: JwkKey[]; expiresAtMs: number } | null = null;

async function fetchFirebaseJwks(): Promise<JwkKey[]> {
  if (cachedJwks && Date.now() < cachedJwks.expiresAtMs) {
    return cachedJwks.keys;
  }
  const resp = await fetch(FIREBASE_JWKS_URL, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) {
    throw new Error(`Falha ao obter chaves públicas do Firebase (HTTP ${resp.status}).`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(21600, Math.max(300, Number(maxAgeMatch[1]))) : 3600;
  const body = (await resp.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedJwks = { keys, expiresAtMs: Date.now() + ttlSec * 1000 };
  return keys;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  if (!FIREBASE_PROJECT_ID) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
      return null;
    }

    const keys = await fetchFirebaseJwks();
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) return null;

    const publicKey = crypto.createPublicKey({
      key: jwk as crypto.JsonWebKey,
      format: 'jwk',
    });
    const signedData = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = decodeBase64Url(parts[2]);

    const ok = crypto.verify('RSA-SHA256', signedData, publicKey, signature);
    if (!ok) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: payload.email_verified === true,
    };
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

async function requireVerifiedAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Sessão não autenticada. Faça login no painel.' });
    return;
  }
  const user = await verifyFirebaseIdToken(match[1].trim());
  if (!user) {
    res.status(401).json({ error: 'Token de sessão inválido ou expirado.' });
    return;
  }
  if (!user.emailVerified) {
    res.status(403).json({ error: 'Confirme seu e-mail para usar o PIX automático.' });
    return;
  }
  req.firebaseUser = user;
  next();
}

function sanitizeAccessToken(raw: unknown): string {
  const supplied = typeof raw === 'string' ? raw.trim() : '';
  const candidate = supplied || (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
  if (!candidate) return '';
  if (candidate.length < 16 || candidate.length > 300 || /[\s\r\n]/.test(candidate)) {
    return '';
  }
  return candidate;
}

function isValidEmail(value: string): boolean {
  return value.length >= 5 && value.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidWebhookNotificationUrl(value: string): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
    return true;
  } catch {
    return false;
  }
}

function mapMpErrorMessage(status: number, body: unknown): string {
  let rawMessage = '';
  let causeCode = '';
  let causeDesc = '';
  if (body && typeof body === 'object') {
    const obj = body as {
      message?: unknown;
      error?: unknown;
      cause?: Array<{ description?: unknown; code?: unknown }>;
    };
    const firstCause = Array.isArray(obj.cause) && obj.cause[0] ? obj.cause[0] : null;
    if (firstCause) {
      if (firstCause.code != null) causeCode = String(firstCause.code).trim();
      if (typeof firstCause.description === 'string') causeDesc = firstCause.description.trim();
    }
    if (typeof obj.message === 'string') rawMessage = obj.message.trim();
    else if (typeof obj.error === 'string') rawMessage = obj.error.trim();
  }

  const combined = `${causeCode} ${causeDesc} ${rawMessage}`.toLowerCase();
  // Safe server-side diagnostic log (never logs access token or payer CPF)
  console.warn(`[mercadopago] HTTP ${status} code=${causeCode || 'none'} msg=${causeDesc || rawMessage || 'empty'}`);

  if (combined.includes('financial identity')) {
    return (
      'O Mercado Pago recusou a criação do PIX ("Financial Identity Use Case"). ' +
      'Verifique: (1) se a conta deste Access Token tem uma Chave PIX cadastrada e identidade validada no app do Mercado Pago; ' +
      '(2) use um e-mail do pagador diferente do e-mail da sua própria conta Mercado Pago; ' +
      '(3) preencha opcionalmente Nome e CPF/CNPJ do pagador e confirme se o token é de Produção (APP_USR-...).'
    );
  }
  if (causeCode === '13253' || combined.includes('without key enabled')) {
    return 'Sua conta Mercado Pago ainda não possui uma Chave PIX cadastrada para gerar QR Code. Cadastre uma chave PIX no app do Mercado Pago e tente novamente.';
  }
  if (combined.includes('collector') && combined.includes('payer')) {
    return 'O e-mail do pagador não pode ser igual ao e-mail da conta vendedora no Mercado Pago. Informe outro e-mail.';
  }
  if (causeDesc) {
    return causeCode ? `${causeDesc} (código ${causeCode})` : causeDesc;
  }
  if (rawMessage) {
    return causeCode ? `${rawMessage} (código ${causeCode})` : rawMessage;
  }
  if (status === 401 || status === 403) {
    return 'Access Token do Mercado Pago inválido ou sem permissão para PIX.';
  }
  return `Erro ao comunicar com o Mercado Pago (HTTP ${status}).`;
}

// Bounded in-memory queue for Mercado Pago webhook notifications
const WEBHOOK_QUEUE_MAX = 250;
const recentWebhookIds = new Map<string, number>();

function recordWebhookPaymentId(paymentId: string): void {
  if (!/^\d{4,24}$/.test(paymentId)) return;
  if (recentWebhookIds.size >= WEBHOOK_QUEUE_MAX) {
    const oldestKey = recentWebhookIds.keys().next().value;
    if (oldestKey) recentWebhookIds.delete(oldestKey);
  }
  recentWebhookIds.set(paymentId, Date.now());
}

function verifyWebhookHmac(req: Request, paymentId: string): boolean {
  const secret = (process.env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    // Allow unverified wake-up hints because status is ALWAYS re-verified directly against Mercado Pago API
    return true;
  }
  const sigHeader = String(req.headers['x-signature'] || '');
  const reqIdHeader = String(req.headers['x-request-id'] || '');
  if (!sigHeader || !reqIdHeader) return false;

  const kv = new Map<string, string>();
  for (const part of sigHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    kv.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  const ts = kv.get('ts');
  const v1 = kv.get('v1');
  if (!ts || !v1) return false;

  const manifest = `id:${paymentId};request-id:${reqIdHeader};ts:${ts};`;
  const computed = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAllowedApiOrigin(req: Request, origin: string): boolean {
  if (!origin) return false;
  if (
    origin === 'capacitor://localhost' ||
    origin === 'https://localhost' ||
    origin === 'http://localhost'
  ) {
    return true;
  }
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (typeof host !== 'string' || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function applyApiCors(req: Request, res: Response, allowAuthorization: boolean): void {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (!origin || !isAllowedApiOrigin(req, origin)) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    allowAuthorization ? 'Content-Type, Authorization' : 'Content-Type',
  );
  res.setHeader('Vary', 'Origin');
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use('/api/client/pix', (req, res, next) => {
    applyApiCors(req, res, false);
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api/stream', (req, res, next) => {
    applyApiCors(req, res, req.path === '/test-url');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', (req, res, next) => {
    if (!req.path.startsWith('/client/pix') && !req.path.startsWith('/stream')) {
      applyApiCors(req, res, true);
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'veloplayer-api', timestamp: new Date().toISOString() });
  });

  // Register authenticated admin's Mercado Pago token in server RAM vault so client APKs can self-renew securely
  app.post('/api/mercadopago/sync-vault', requireVerifiedAdmin, (req: AuthedRequest, res) => {
    const ownerId = req.firebaseUser?.uid || '';
    const enabled = req.body?.enabled !== false;
    const accessToken = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';
    if (enabled && accessToken) {
      if (accessToken.length < 16 || accessToken.length > 300 || /[\s\r\n]/.test(accessToken)) {
        res.status(400).json({ error: 'Token inválido.' });
        return;
      }
      setVaultToken(ownerId, accessToken, true);
    } else {
      setVaultToken(ownerId, '', false);
    }
    res.json({ ok: true, active: ownerTokenVault.has(ownerId) });
  });

  // Public non-secret PIX offer for first-access (unlinked) devices
  app.get('/api/client/pix/offer', async (req, res) => {
    const requestedOwner = typeof req.query.owner === 'string' ? req.query.owner.trim() : '';
    const ownerId = resolveDefaultOfferOwnerId(requestedOwner);
    if (!ownerId) {
      res.json({ enabled: false, ready: false });
      return;
    }
    const offer = await fetchPublicPixOffer(ownerId);
    if (!offer) {
      res.json({ enabled: false, ready: false });
      return;
    }
    if (!offer.pixEnabled) {
      res.json({
        enabled: false,
        ready: false,
        ownerId: offer.ownerId,
        appName: offer.appName,
        accentColor: offer.accentColor,
        supportContact: offer.supportContact,
        firstAccessBackdropUrl: offer.firstAccessBackdropUrl,
        christianThemeEnabled: offer.christianThemeEnabled,
      });
      return;
    }
    const hasToken = Boolean(resolveServerTokenForOwner(offer.ownerId));
    res.json({
      enabled: true,
      ready: hasToken,
      ownerId: offer.ownerId,
      appName: offer.appName,
      accentColor: offer.accentColor,
      supportContact: offer.supportContact,
      planTitle: offer.pixPlanTitle,
      monthlyPriceCents: offer.pixMonthlyPriceCents,
      monthlyDays: offer.pixMonthlyDays,
      firstAccessBackdropUrl: offer.firstAccessBackdropUrl,
      christianThemeEnabled: offer.christianThemeEnabled,
    });
  });

  // Self-service PIX creation initiated by customer device (existing renewal OR first-access auto-enrollment)
  app.post('/api/client/pix/create', async (req, res) => {
    const rawMac = typeof req.body?.macAddress === 'string' ? req.body.macAddress.trim().toUpperCase() : '';
    const rawKey = typeof req.body?.deviceKey === 'string' ? req.body.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') : '';
    const months = Number(req.body?.months ?? 1);
    const rawEmail = typeof req.body?.payerEmail === 'string' ? req.body.payerEmail.trim() : '';
    const rawClientName = typeof req.body?.clientName === 'string' ? req.body.clientName.trim().slice(0, 80) : '';
    const rawOwnerId = typeof req.body?.ownerId === 'string' ? req.body.ownerId.trim() : '';
    const rawPayerCpf = req.body?.payerCpf;

    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(rawMac) || rawKey.length < 4 || rawKey.length > 20) {
      res.status(400).json({ error: 'Identificação do dispositivo inválida.' });
      return;
    }
    if (!ALLOWED_CLIENT_MONTHS.has(months)) {
      res.status(400).json({ error: 'Selecione um período válido (1, 2, 3, 6 ou 12 meses).' });
      return;
    }

    const lookupHash = computeLookupHashServer(rawMac, rawKey);
    if (!checkClientPixRateLimit(lookupHash)) {
      res.status(429).json({ error: 'Muitas tentativas seguidas. Aguarde alguns minutos.' });
      return;
    }

    let isNewDevice = false;
    let ownerId = '';
    let appName = 'VeloPlayer';
    let basePlanTitle = 'Pacote Mensal';
    let basePriceCents = 3000;
    let baseDays = 30;

    const deviceConfig = await fetchPublicDeviceConfig(lookupHash);
    if (deviceConfig && deviceConfig.ownerId) {
      if (deviceConfig.status === 'suspended') {
        res.status(403).json({ error: 'Dispositivo suspenso. Fale com o suporte para desbloqueio.' });
        return;
      }
      if (!deviceConfig.pixEnabled) {
        res.status(403).json({ error: 'Renovação automática por PIX não está habilitada para este app.' });
        return;
      }
      ownerId = deviceConfig.ownerId;
      appName = deviceConfig.appName;
      basePlanTitle = deviceConfig.pixPlanTitle || 'Pacote Mensal';
      basePriceCents = deviceConfig.pixMonthlyPriceCents;
      baseDays = deviceConfig.pixMonthlyDays;
    } else {
      // First-access self-enrollment via public non-secret offer
      const fallbackOwner = resolveDefaultOfferOwnerId(rawOwnerId);
      const offer = fallbackOwner ? await fetchPublicPixOffer(fallbackOwner) : null;
      if (!offer || !offer.pixEnabled) {
        res.status(404).json({
          error: 'Ativação automática por PIX não está habilitada neste servidor. Fale com o suporte.',
        });
        return;
      }
      isNewDevice = true;
      ownerId = offer.ownerId;
      appName = offer.appName;
      basePlanTitle = offer.pixPlanTitle || 'Pacote Mensal';
      basePriceCents = offer.pixMonthlyPriceCents;
      baseDays = offer.pixMonthlyDays;
    }

    const accessToken = resolveServerTokenForOwner(ownerId);
    if (!accessToken) {
      res.status(503).json({
        error: 'Pagamento PIX temporariamente indisponível. Peça ao administrador para abrir o painel web ou ativar o token no servidor.',
      });
      return;
    }

    const amountCents = Math.max(100, Math.min(10000000, basePriceCents * months));
    const daysToAdd = Math.max(1, Math.min(3650, baseDays * months));
    const planTitle = months === 1 ? basePlanTitle : `Pacote ${months} meses`;
    const payerEmail = isValidEmail(rawEmail)
      ? rawEmail
      : `cliente.${lookupHash.slice(0, 10)}@veloplayer.app`;

    const idempotencyKey = `self_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    const dateOfExpiration = formatMpExpirationIso(30);
    const appBaseUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const defaultWebhook = appBaseUrl ? `${appBaseUrl}/api/mercadopago/webhook` : '';
    const externalReference = isNewDevice
      ? `self:${lookupHash}:new:${idempotencyKey}`
      : `self:${lookupHash}:${idempotencyKey}`;

    const payload: Record<string, unknown> = {
      transaction_amount: Math.round(amountCents) / 100,
      description: `${appName} - ${planTitle} (${rawMac})`.slice(0, 120),
      payment_method_id: 'pix',
      payer: buildMpPayerPayload({
        email: payerEmail,
        payerName: rawClientName,
        payerCpf: rawPayerCpf,
      }),
      external_reference: externalReference,
      date_of_expiration: dateOfExpiration,
    };
    if (isValidWebhookNotificationUrl(defaultWebhook)) {
      payload.notification_url = defaultWebhook;
    }

    try {
      const mpResp = await fetch(`${MP_API_BASE}/v1/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      const data = (await mpResp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!mpResp.ok || !data) {
        res.status(mpResp.status >= 400 && mpResp.status < 600 ? mpResp.status : 502).json({
          error: mapMpErrorMessage(mpResp.status, data),
        });
        return;
      }

      const poi = (data.point_of_interaction as Record<string, unknown> | undefined) ?? {};
      const txData = (poi.transaction_data as Record<string, unknown> | undefined) ?? {};
      const mpPaymentId = String(data.id ?? '').replace(/[^0-9]/g, '').slice(0, 32);
      const qrCode = typeof txData.qr_code === 'string' ? txData.qr_code : '';
      const qrCodeBase64 =
        typeof txData.qr_code_base64 === 'string'
          ? txData.qr_code_base64.replace(/\s+/g, '')
          : '';
      const rawTicketUrl = typeof txData.ticket_url === 'string' ? txData.ticket_url.trim() : '';
      const ticketUrl = rawTicketUrl.startsWith('https://') ? rawTicketUrl.slice(0, 500) : '';
      const expiresAtIso =
        typeof data.date_of_expiration === 'string' ? data.date_of_expiration : dateOfExpiration;

      await writePendingClientPixRequestToFirestore(lookupHash, {
        ownerId,
        macAddress: rawMac,
        deviceKey: rawKey,
        clientName: rawClientName || undefined,
        isNewDevice,
        mpPaymentId,
        planTitle,
        amountCents,
        daysToAdd,
        payerEmail,
        qrCode,
        qrCodeBase64,
        ticketUrl,
        expiresAtIso,
      });

      res.status(201).json({
        mpPaymentId,
        planTitle,
        amountCents,
        daysToAdd,
        qrCode,
        qrCodeBase64,
        ticketUrl,
        expiresAtIso,
        status: typeof data.status === 'string' ? data.status : 'pending',
        isNewDevice,
      });
    } catch {
      res.status(502).json({ error: 'Falha ao gerar o QR Code no Mercado Pago. Tente novamente.' });
    }
  });

  // Self-service PIX status check verified directly against Mercado Pago API (supports renewals & first access)
  app.post('/api/client/pix/status', async (req, res) => {
    const rawMac = typeof req.body?.macAddress === 'string' ? req.body.macAddress.trim().toUpperCase() : '';
    const rawKey = typeof req.body?.deviceKey === 'string' ? req.body.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') : '';
    const rawOwnerId = typeof req.body?.ownerId === 'string' ? req.body.ownerId.trim() : '';
    const mpPaymentId = String(req.body?.mpPaymentId ?? '').trim();

    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(rawMac) || rawKey.length < 4 || rawKey.length > 20) {
      res.status(400).json({ error: 'Identificação do dispositivo inválida.' });
      return;
    }
    if (!/^\d{4,24}$/.test(mpPaymentId)) {
      res.status(400).json({ error: 'ID de pagamento inválido.' });
      return;
    }

    const lookupHash = computeLookupHashServer(rawMac, rawKey);
    const deviceConfig = await fetchPublicDeviceConfig(lookupHash);

    let ownerId = '';
    let basePriceCents = 3000;
    let baseDays = 30;
    let currentExpiresAt = '';
    let isNewDevice = false;

    if (deviceConfig && deviceConfig.ownerId) {
      if (deviceConfig.status === 'suspended') {
        res.status(403).json({ error: 'Dispositivo suspenso.' });
        return;
      }
      ownerId = deviceConfig.ownerId;
      basePriceCents = deviceConfig.pixMonthlyPriceCents;
      baseDays = deviceConfig.pixMonthlyDays;
      currentExpiresAt = deviceConfig.expiresAt;
    } else {
      const fallbackOwner = resolveDefaultOfferOwnerId(rawOwnerId);
      const offer = fallbackOwner ? await fetchPublicPixOffer(fallbackOwner) : null;
      if (!offer || !offer.ownerId) {
        res.status(404).json({ error: 'Dispositivo ou plano não encontrado.' });
        return;
      }
      isNewDevice = true;
      ownerId = offer.ownerId;
      basePriceCents = offer.pixMonthlyPriceCents;
      baseDays = offer.pixMonthlyDays;
    }

    const accessToken = resolveServerTokenForOwner(ownerId);
    if (!accessToken) {
      res.status(503).json({ error: 'Servidor aguardando conexão do painel para confirmar o PIX.' });
      return;
    }

    try {
      const mpResp = await fetch(`${MP_API_BASE}/v1/payments/${encodeURIComponent(mpPaymentId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });
      const data = (await mpResp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!mpResp.ok || !data) {
        res.status(mpResp.status >= 400 && mpResp.status < 600 ? mpResp.status : 502).json({
          error: mapMpErrorMessage(mpResp.status, data),
        });
        return;
      }

      const extRef = typeof data.external_reference === 'string' ? data.external_reference : '';
      if (!extRef.startsWith(`self:${lookupHash}:`)) {
        res.status(403).json({ error: 'Este pagamento não pertence a este dispositivo.' });
        return;
      }

      const status = typeof data.status === 'string' ? data.status : 'pending';
      const dateApproved = typeof data.date_approved === 'string' ? data.date_approved : '';
      const paidAmountCents =
        typeof data.transaction_amount === 'number'
          ? Math.round(data.transaction_amount * 100)
          : 0;
      const inferredMonths = Math.max(
        1,
        Math.round(paidAmountCents / Math.max(100, basePriceCents)),
      );
      const daysToAdd = Math.max(1, Math.min(3650, baseDays * inferredMonths));

      if (status === 'approved') {
        const newExpiresAt = addDaysToIsoUtc(currentExpiresAt, daysToAdd);
        res.json({
          mpPaymentId,
          status: 'approved',
          dateApproved,
          daysToAdd,
          newExpiresAt,
          receiptSig: signClientReceipt(lookupHash, mpPaymentId, newExpiresAt),
          isNewDevice: isNewDevice || extRef.startsWith(`self:${lookupHash}:new:`),
        });
        return;
      }

      res.json({
        mpPaymentId,
        status,
        dateApproved: '',
        daysToAdd: 0,
        newExpiresAt: '',
        receiptSig: '',
        isNewDevice,
      });
    } catch {
      res.status(502).json({ error: 'Falha ao consultar o Mercado Pago.' });
    }
  });

  // Validate Mercado Pago Access Token using real /users/me endpoint
  app.post('/api/mercadopago/test-token', requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    const accessToken = sanitizeAccessToken(req.body?.accessToken);
    if (!accessToken) {
      res.status(400).json({ error: 'Informe um Access Token válido do Mercado Pago.' });
      return;
    }
    if (req.firebaseUser?.uid) {
      setVaultToken(req.firebaseUser.uid, accessToken, true);
    }

    try {
      const mpResp = await fetch(`${MP_API_BASE}/users/me`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });
      const data = (await mpResp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!mpResp.ok || !data) {
        res.status(mpResp.status >= 400 && mpResp.status < 600 ? mpResp.status : 502).json({
          error: mapMpErrorMessage(mpResp.status, data),
        });
        return;
      }

      res.json({
        ok: true,
        accountId: String(data.id ?? ''),
        nickname: typeof data.nickname === 'string' ? data.nickname : '',
        email: typeof data.email === 'string' ? data.email : '',
        siteId: typeof data.site_id === 'string' ? data.site_id : '',
      });
    } catch {
      res.status(502).json({ error: 'Tempo esgotado ou falha de conexão com o Mercado Pago.' });
    }
  });

  // Create real PIX charge on Mercado Pago
  app.post('/api/mercadopago/pix', requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    const accessToken = sanitizeAccessToken(req.body?.accessToken);
    if (!accessToken) {
      res.status(400).json({ error: 'Configure o Access Token do Mercado Pago antes de gerar o PIX.' });
      return;
    }
    if (req.firebaseUser?.uid) {
      setVaultToken(req.firebaseUser.uid, accessToken, true);
    }

    const rawAmount = Number(req.body?.amount);
    if (!Number.isFinite(rawAmount) || rawAmount < 1 || rawAmount > 100000) {
      res.status(400).json({ error: 'Valor do PIX inválido (use entre R$ 1,00 e R$ 100.000,00).' });
      return;
    }
    const transactionAmount = Math.round(rawAmount * 100) / 100;

    const description =
      typeof req.body?.description === 'string'
        ? req.body.description.trim().slice(0, 120) || 'Renovação mensal'
        : 'Renovação mensal';

    const rawEmail = typeof req.body?.payerEmail === 'string' ? req.body.payerEmail.trim() : '';
    const payerEmail = isValidEmail(rawEmail)
      ? rawEmail
      : isValidEmail(req.firebaseUser?.email || '')
        ? req.firebaseUser!.email
        : '';
    if (!payerEmail) {
      res.status(400).json({ error: 'Informe um e-mail válido do pagador para gerar o PIX.' });
      return;
    }

    const externalReference =
      typeof req.body?.externalReference === 'string'
        ? req.body.externalReference.trim().replace(/[^a-zA-Z0-9_\-:]/g, '').slice(0, 120)
        : '';

    const rawNotificationUrl =
      typeof req.body?.notificationUrl === 'string' ? req.body.notificationUrl.trim() : '';
    const appBaseUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const defaultWebhook = appBaseUrl ? `${appBaseUrl}/api/mercadopago/webhook` : '';
    const notificationUrl = isValidWebhookNotificationUrl(rawNotificationUrl)
      ? rawNotificationUrl
      : isValidWebhookNotificationUrl(defaultWebhook)
        ? defaultWebhook
        : '';

    const rawIdempotency =
      typeof req.body?.idempotencyKey === 'string'
        ? req.body.idempotencyKey.trim().replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 64)
        : '';
    const idempotencyKey = rawIdempotency || crypto.randomUUID();

    const expiresInMinutes =
      typeof req.body?.expiresInMinutes === 'number' && Number.isFinite(req.body.expiresInMinutes)
        ? Math.max(10, Math.min(1440, Math.trunc(req.body.expiresInMinutes)))
        : 30;
    const dateOfExpiration = formatMpExpirationIso(expiresInMinutes);

    const payload: Record<string, unknown> = {
      transaction_amount: transactionAmount,
      description,
      payment_method_id: 'pix',
      payer: buildMpPayerPayload({
        email: payerEmail,
        payerName: req.body?.payerName,
        payerCpf: req.body?.payerCpf,
      }),
      date_of_expiration: dateOfExpiration,
    };
    if (externalReference) payload.external_reference = externalReference;
    if (notificationUrl) payload.notification_url = notificationUrl;

    try {
      const mpResp = await fetch(`${MP_API_BASE}/v1/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });

      const data = (await mpResp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!mpResp.ok || !data) {
        res.status(mpResp.status >= 400 && mpResp.status < 600 ? mpResp.status : 502).json({
          error: mapMpErrorMessage(mpResp.status, data),
        });
        return;
      }

      const poi = (data.point_of_interaction as Record<string, unknown> | undefined) ?? {};
      const txData = (poi.transaction_data as Record<string, unknown> | undefined) ?? {};

      const qrCode = typeof txData.qr_code === 'string' ? txData.qr_code : '';
      const qrCodeBase64 =
        typeof txData.qr_code_base64 === 'string'
          ? txData.qr_code_base64.replace(/\s+/g, '')
          : '';
      const ticketUrl = typeof txData.ticket_url === 'string' ? txData.ticket_url : '';

      res.status(201).json({
        mpPaymentId: String(data.id ?? ''),
        status: typeof data.status === 'string' ? data.status : 'pending',
        statusDetail: typeof data.status_detail === 'string' ? data.status_detail : '',
        transactionAmount:
          typeof data.transaction_amount === 'number' ? data.transaction_amount : transactionAmount,
        qrCode,
        qrCodeBase64,
        ticketUrl,
        expiresAt:
          typeof data.date_of_expiration === 'string'
            ? data.date_of_expiration
            : dateOfExpiration,
        dateApproved: typeof data.date_approved === 'string' ? data.date_approved : '',
      });
    } catch {
      res.status(502).json({ error: 'Falha ao conectar com a API do Mercado Pago para gerar o QR Code.' });
    }
  });

  // Check real PIX payment status directly against Mercado Pago API
  app.post('/api/mercadopago/status', requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    const accessToken = sanitizeAccessToken(req.body?.accessToken);
    if (!accessToken) {
      res.status(400).json({ error: 'Access Token do Mercado Pago não configurado.' });
      return;
    }

    const mpPaymentId = String(req.body?.mpPaymentId ?? '').trim();
    if (!/^\d{4,24}$/.test(mpPaymentId)) {
      res.status(400).json({ error: 'ID de pagamento Mercado Pago inválido.' });
      return;
    }

    try {
      const mpResp = await fetch(`${MP_API_BASE}/v1/payments/${encodeURIComponent(mpPaymentId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });
      const data = (await mpResp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!mpResp.ok || !data) {
        res.status(mpResp.status >= 400 && mpResp.status < 600 ? mpResp.status : 502).json({
          error: mapMpErrorMessage(mpResp.status, data),
        });
        return;
      }

      const notifiedRecently = recentWebhookIds.has(mpPaymentId);
      if (notifiedRecently && data.status !== 'pending') {
        recentWebhookIds.delete(mpPaymentId);
      }

      res.json({
        mpPaymentId: String(data.id ?? mpPaymentId),
        status: typeof data.status === 'string' ? data.status : 'pending',
        statusDetail: typeof data.status_detail === 'string' ? data.status_detail : '',
        dateApproved: typeof data.date_approved === 'string' ? data.date_approved : '',
        transactionAmount:
          typeof data.transaction_amount === 'number' ? data.transaction_amount : 0,
        externalReference:
          typeof data.external_reference === 'string' ? data.external_reference : '',
      });
    } catch {
      res.status(502).json({ error: 'Falha ao consultar o status do pagamento no Mercado Pago.' });
    }
  });

  // Cancel a pending PIX payment directly on Mercado Pago
  app.post('/api/mercadopago/cancel', requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    const accessToken = sanitizeAccessToken(req.body?.accessToken);
    if (!accessToken) {
      res.status(400).json({ error: 'Access Token do Mercado Pago não configurado.' });
      return;
    }

    const mpPaymentId = String(req.body?.mpPaymentId ?? '').trim();
    if (!/^\d{4,24}$/.test(mpPaymentId)) {
      res.status(400).json({ error: 'ID de pagamento Mercado Pago inválido.' });
      return;
    }

    try {
      const mpResp = await fetch(`${MP_API_BASE}/v1/payments/${encodeURIComponent(mpPaymentId)}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ status: 'cancelled' }),
        signal: AbortSignal.timeout(10000),
      });
      const data = (await mpResp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!mpResp.ok || !data) {
        res.status(mpResp.status >= 400 && mpResp.status < 600 ? mpResp.status : 502).json({
          error: mapMpErrorMessage(mpResp.status, data),
        });
        return;
      }

      res.json({
        mpPaymentId: String(data.id ?? mpPaymentId),
        status: typeof data.status === 'string' ? data.status : 'cancelled',
      });
    } catch {
      res.status(502).json({ error: 'Falha ao cancelar a cobrança no Mercado Pago.' });
    }
  });

  // Optional webhook endpoint for instant Mercado Pago notifications
  app.post('/api/mercadopago/webhook', (req, res) => {
    const body = (req.body ?? {}) as { type?: unknown; action?: unknown; data?: { id?: unknown } };
    const queryId = typeof req.query['data.id'] === 'string' ? req.query['data.id'] : '';
    const bodyId = body.data?.id != null ? String(body.data.id) : '';
    const paymentId = (queryId || bodyId).trim();

    if (/^\d{4,24}$/.test(paymentId)) {
      if (!verifyWebhookHmac(req, paymentId)) {
        res.status(401).json({ received: false });
        return;
      }
      recordWebhookPaymentId(paymentId);
    }

    res.status(200).json({ received: true });
  });

  // Return recently webhook-notified IDs so the authenticated admin panel prioritizes re-verifying them
  app.post('/api/mercadopago/webhook-hints', requireVerifiedAdmin, (_req, res) => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    const ids: string[] = [];
    for (const [id, ts] of recentWebhookIds.entries()) {
      if (ts < cutoff) {
        recentWebhookIds.delete(id);
      } else {
        ids.push(id);
      }
    }
    res.json({ paymentIds: ids });
  });

  // Issue a short-lived signed stream proxy token when enabled for the device
  app.post('/api/stream/token', async (req, res) => {
    const rawMac = typeof req.body?.macAddress === 'string' ? req.body.macAddress.trim().toUpperCase() : '';
    const rawKey = typeof req.body?.deviceKey === 'string' ? req.body.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') : '';
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';

    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(rawMac) || rawKey.length < 4 || rawKey.length > 20) {
      res.status(400).json({ error: 'Identificação do dispositivo inválida.' });
      return;
    }
    const safeTarget = await assertSafePublicUrl(rawUrl);
    if (!safeTarget) {
      res.status(400).json({ error: 'URL de transmissão inválida ou não permitida.' });
      return;
    }

    const lookupHash = computeLookupHashServer(rawMac, rawKey);
    if (!checkStreamTokenRateLimit(lookupHash)) {
      res.status(429).json({ error: 'Muitas solicitações de token. Aguarde alguns segundos.' });
      return;
    }

    const deviceConfig = await fetchPublicDeviceConfig(lookupHash);
    if (!deviceConfig || !deviceConfig.ownerId) {
      res.status(404).json({ error: 'Dispositivo não encontrado.' });
      return;
    }
    if (deviceConfig.status === 'suspended') {
      res.status(403).json({ error: 'Dispositivo suspenso.' });
      return;
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    if (deviceConfig.expiresAt && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(deviceConfig.expiresAt) && deviceConfig.expiresAt < todayIso) {
      res.status(403).json({ error: 'Licença expirada.' });
      return;
    }
    if (!deviceConfig.streamProxyEnabled) {
      res.json({ enabled: false, proxyUrl: '' });
      return;
    }

    const ttlMinutes = Math.max(10, Math.min(720, deviceConfig.streamTokenTtlMinutes || 120));
    const ttlSeconds = ttlMinutes * 60;
    const expMs = Date.now() + ttlSeconds * 1000;
    const streamToken = signStreamToken(lookupHash, safeTarget.toString(), expMs);
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const base = host ? `${proto}://${host}` : '';
    const proxyUrl = `${base}/api/stream/proxy?token=${encodeURIComponent(streamToken)}`;

    res.json({
      enabled: true,
      streamToken,
      proxyUrl,
      expiresAtIso: new Date(expMs).toISOString(),
      ttlSeconds,
    });
  });

  // SSRF-guarded HLS & video proxy using short-lived signed tokens
  app.get('/api/stream/proxy', async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const verified = verifyStreamToken(token);
    if (!verified) {
      res.status(403).json({ error: 'Token de reprodução inválido ou expirado.' });
      return;
    }

    try {
      const forwardHeaders: Record<string, string> = {
        'User-Agent': 'VeloPlayer/1.0 (Android TV)',
      };
      if (typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range.trim())) {
        forwardHeaders.Range = req.headers.range.trim();
      }
      const { response: upstream, finalUrl } = await safeFetchWithRedirects(verified.u, {
        method: 'GET',
        headers: forwardHeaders,
        timeoutMs: 15000,
      });

      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).end();
        return;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      const isM3u8 =
        contentType.includes('mpegurl') ||
        contentType.includes('m3u8') ||
        /\.m3u8(\?|$)/i.test(finalUrl);

      if (isM3u8) {
        const text = await upstream.text();
        if (text.length > MAX_PLAYLIST_PROXY_BYTES) {
          res.status(502).json({ error: 'Lista de transmissão excede o limite permitido.' });
          return;
        }
        const rewritten = rewriteHlsPlaylistWithSignedProxy(
          text,
          finalUrl,
          verified.h,
          verified.e,
          '/api/stream/proxy',
        );
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewritten);
        return;
      }

      res.status(upstream.status);
      if (contentType) res.setHeader('Content-Type', contentType);
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      res.setHeader('Cache-Control', 'no-store');

      if (!upstream.body) {
        res.end();
        return;
      }

      const reader = upstream.body.getReader();
      req.on('close', () => {
        void reader.cancel().catch(() => {});
      });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } catch (err) {
      if (err instanceof Error && err.message === 'BLOCKED_URL') {
        res.status(403).json({ error: 'Destino de stream não permitido.' });
        return;
      }
      if (!res.headersSent) {
        res.status(502).json({ error: 'Falha ao conectar ao servidor de transmissão.' });
      } else {
        res.end();
      }
    }
  });

  // Admin diagnostic probe to test DNS / M3U / Stream reachability and latency
  app.post('/api/stream/test-url', requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const safeUrl = await assertSafePublicUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).json({ ok: false, status: 0, latencyMs: 0, contentType: '', error: 'URL inválida ou endereço privado bloqueado.' });
      return;
    }

    const started = Date.now();
    try {
      let result = await safeFetchWithRedirects(safeUrl.toString(), {
        method: 'HEAD',
        headers: { 'User-Agent': 'VeloPlayer-HealthCheck/1.0' },
        timeoutMs: 8000,
      });
      if (result.response.status === 405 || result.response.status === 403 || result.response.status === 400) {
        result = await safeFetchWithRedirects(safeUrl.toString(), {
          method: 'GET',
          headers: { 'User-Agent': 'VeloPlayer-HealthCheck/1.0', Range: 'bytes=0-1023' },
          timeoutMs: 8000,
        });
      }
      const latencyMs = Math.max(1, Date.now() - started);
      const contentType = (result.response.headers.get('content-type') || '').slice(0, 120);
      const ok = result.response.status >= 200 && result.response.status < 400;
      res.json({
        ok,
        status: result.response.status,
        latencyMs,
        contentType,
        finalHost: (() => {
          try {
            return new URL(result.finalUrl).host;
          } catch {
            return '';
          }
        })(),
      });
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - started);
      const msg =
        err instanceof Error && err.message === 'BLOCKED_URL'
          ? 'Redirecionamento para endereço privado bloqueado.'
          : 'Servidor não respondeu ou tempo esgotado.';
      res.status(200).json({ ok: false, status: 0, latencyMs, contentType: '', error: msg });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VeloPlayer server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
