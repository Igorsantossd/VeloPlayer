import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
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

function loadFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    return typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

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
  if (body && typeof body === 'object') {
    const obj = body as {
      message?: unknown;
      cause?: Array<{ description?: unknown; code?: unknown }>;
    };
    const firstCause = Array.isArray(obj.cause) && obj.cause[0] ? obj.cause[0] : null;
    if (firstCause && typeof firstCause.description === 'string' && firstCause.description.trim()) {
      return firstCause.description.trim();
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message.trim();
    }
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

function makeOriginCorsHeaders(req: Request, res: Response): void {
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (typeof origin === 'string' && typeof host === 'string') {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
    } catch {
      // ignore invalid origin
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use('/api', (req, res, next) => {
    makeOriginCorsHeaders(req, res);
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Validate Mercado Pago Access Token using real /users/me endpoint
  app.post('/api/mercadopago/test-token', requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    const accessToken = sanitizeAccessToken(req.body?.accessToken);
    if (!accessToken) {
      res.status(400).json({ error: 'Informe um Access Token válido do Mercado Pago.' });
      return;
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
    const dateOfExpiration = new Date(Date.now() + expiresInMinutes * 60 * 1000).toISOString();

    const payload: Record<string, unknown> = {
      transaction_amount: transactionAmount,
      description,
      payment_method_id: 'pix',
      payer: {
        email: payerEmail,
      },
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
