import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseConfig {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const parsed = JSON.parse(raw) as Partial<FirebaseConfig>;
  if (!parsed.projectId || !parsed.firestoreDatabaseId) {
    throw new Error('Invalid firebase-applet-config.json');
  }
  return {
    projectId: parsed.projectId,
    firestoreDatabaseId: parsed.firestoreDatabaseId,
  };
}

const firebaseConfig = loadFirebaseConfig();
const BOOTSTRAP_ADMIN_EMAIL = 'tibularbell@gmail.com';
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

// Server-only ephemeral/env signing key for OAuth state & LINE profile verification
const SERVER_SIGNING_SECRET = process.env.SESSION_SECRET?.trim()
  ? Buffer.from(process.env.SESSION_SECRET.trim(), 'utf-8')
  : crypto.randomBytes(32);

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  token: string;
}

interface AuthenticatedRequest extends Request {
  caller?: VerifiedCaller;
}

function sanitizeText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isValidLineUserId(id: string): boolean {
  return /^U[0-9a-fA-F]{32}$/.test(id);
}

function getAppBaseUrl(req: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const proto = forwardedProto || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function signOAuthState(payload: { nonce: string; iat: number; redirectUri: string }): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SERVER_SIGNING_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyOAuthState(stateToken: string): { nonce: string; iat: number; redirectUri: string } | null {
  const parts = stateToken.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SERVER_SIGNING_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as {
      nonce?: string;
      iat?: number;
      redirectUri?: string;
    };
    if (!parsed.nonce || typeof parsed.iat !== 'number' || !parsed.redirectUri) return null;
    // 10-minute expiration window
    if (Date.now() - parsed.iat > 10 * 60 * 1000) return null;
    return { nonce: parsed.nonce, iat: parsed.iat, redirectUri: parsed.redirectUri };
  } catch {
    return null;
  }
}

function safeJsonForHtml(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// Sliding-window in-memory rate limiter for /api/*
const rateBuckets = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 50;

function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const timestamps = (rateBuckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    return;
  }
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  next();
}

async function requireVerifiedAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) {
    res.status(401).json({ error: 'Invalid bearer token' });
    return;
  }

  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${firebaseConfig.projectId}`,
      audience: firebaseConfig.projectId,
    });

    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    const email = typeof payload.email === 'string' ? payload.email : '';
    const emailVerified = payload.email_verified === true;

    if (!uid || !email || !emailVerified) {
      res.status(403).json({ error: 'Verified email account required' });
      return;
    }

    req.caller = { uid, email, emailVerified, token };
    next();
  } catch {
    res.status(401).json({ error: 'Token verification failed' });
  }
}

async function isCallerAdmin(caller: VerifiedCaller): Promise<boolean> {
  if (caller.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(
      firebaseConfig.firestoreDatabaseId
    )}/documents/admins/${encodeURIComponent(caller.uid)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${caller.token}`,
      },
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!req.caller) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const admin = await isCallerAdmin(req.caller);
  if (!admin) {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  next();
}

interface LineDispatchResult {
  deliveryStatus: 'sent' | 'preview_only' | 'failed';
  configured: boolean;
  messagePreview: string;
  recipientCount: number;
  errorDetail?: string;
}

function buildBookingFlexPayload(params: {
  title: string;
  accentHex: string;
  queueCode: string;
  serviceName: string;
  bookingDate: string;
  timeSlot: string;
  customerName: string;
  statusLabel: string;
  priceText?: string;
  footerNote?: string;
}) {
  const rows = [
    { label: 'บริการ', value: params.serviceName },
    { label: 'วันและเวลา', value: `${params.bookingDate} · ${params.timeSlot} น.` },
    { label: 'ผู้จอง', value: params.customerName },
    { label: 'สถานะ', value: params.statusLabel },
  ];
  if (params.priceText) {
    rows.push({ label: 'ค่าบริการ', value: params.priceText });
  }

  return {
    type: 'flex',
    altText: `${params.title} [${params.queueCode}] ${params.serviceName} (${params.bookingDate} ${params.timeSlot})`,
    contents: {
      type: 'bubble',
      size: 'kilo',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: params.accentHex,
        paddingAll: '14px',
        contents: [
          {
            type: 'text',
            text: 'KiuFlow Booking Alert',
            color: '#FFFFFFCC',
            size: 'xs',
            weight: 'bold',
          },
          {
            type: 'text',
            text: params.title,
            color: '#FFFFFF',
            size: 'md',
            weight: 'bold',
            margin: 'xs',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '14px',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#F8FAFC',
            cornerRadius: '8px',
            paddingAll: '10px',
            margin: 'none',
            contents: [
              { type: 'text', text: 'หมายเลขคิวของคุณ', color: '#64748B', size: 'xxs' },
              { type: 'text', text: params.queueCode, color: '#0F172A', size: 'lg', weight: 'bold', margin: 'xs' },
            ],
          },
          { type: 'separator', margin: 'sm', color: '#E2E8F0' },
          ...rows.map((row) => ({
            type: 'box',
            layout: 'baseline',
            spacing: 'sm',
            contents: [
              { type: 'text', text: row.label, color: '#64748B', size: 'xs', flex: 3 },
              { type: 'text', text: row.value, color: '#0F172A', size: 'xs', weight: 'bold', flex: 5, wrap: true },
            ],
          })),
          ...(params.footerNote
            ? [
                { type: 'separator', margin: 'sm', color: '#E2E8F0' },
                {
                  type: 'text',
                  text: params.footerNote,
                  color: '#475569',
                  size: 'xxs',
                  wrap: true,
                  margin: 'sm',
                },
              ]
            : []),
        ],
      },
    },
  };
}

async function dispatchLineMessage(params: {
  textPreview: string;
  flexMessage?: Record<string, unknown>;
  customerLineUserId?: string;
  notifyAdmin?: boolean;
}): Promise<LineDispatchResult> {
  const accessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim() || '';
  const adminUserId = process.env.LINE_ADMIN_USER_ID?.trim() || '';

  if (!accessToken) {
    return {
      deliveryStatus: 'preview_only',
      configured: false,
      messagePreview: params.textPreview,
      recipientCount: 0,
    };
  }

  const messages = params.flexMessage
    ? [params.flexMessage]
    : [{ type: 'text', text: params.textPreview }];

  const targets: string[] = [];
  if (params.notifyAdmin !== false && adminUserId && isValidLineUserId(adminUserId)) {
    targets.push(adminUserId);
  }
  if (params.customerLineUserId && isValidLineUserId(params.customerLineUserId) && !targets.includes(params.customerLineUserId)) {
    targets.push(params.customerLineUserId);
  }

  try {
    if (targets.length === 0) {
      const resp = await fetch('https://api.line.me/v2/bot/message/broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ messages }),
      });

      if (!resp.ok) {
        const errBody = await resp.text();
        return {
          deliveryStatus: 'failed',
          configured: true,
          messagePreview: params.textPreview,
          recipientCount: 0,
          errorDetail: `LINE API ${resp.status}: ${errBody.slice(0, 180)}`,
        };
      }

      return {
        deliveryStatus: 'sent',
        configured: true,
        messagePreview: params.textPreview,
        recipientCount: 1,
      };
    }

    let sentCount = 0;
    let lastError = '';
    for (const to of targets) {
      const resp = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ to, messages }),
      });
      if (resp.ok) {
        sentCount += 1;
      } else {
        const errBody = await resp.text();
        lastError = `LINE API ${resp.status}: ${errBody.slice(0, 160)}`;
      }
    }

    if (sentCount === 0) {
      return {
        deliveryStatus: 'failed',
        configured: true,
        messagePreview: params.textPreview,
        recipientCount: 0,
        errorDetail: lastError || 'LINE dispatch failed',
      };
    }

    return {
      deliveryStatus: 'sent',
      configured: true,
      messagePreview: params.textPreview,
      recipientCount: sentCount,
    };
  } catch (err) {
    return {
      deliveryStatus: 'failed',
      configured: true,
      messagePreview: params.textPreview,
      recipientCount: 0,
      errorDetail: err instanceof Error ? err.message : 'Network error',
    };
  }
}

const EVENT_TITLES: Record<string, { title: string; statusLabel: string; color: string; footerNote?: string }> = {
  booking_created: {
    title: 'จองคิวบริการสำเร็จ',
    statusLabel: 'รอยืนยันคิว',
    color: '#0F766E',
    footerNote: 'ระบบบันทึกคิวของคุณแล้ว และจะแจ้งเตือนผ่าน LINE เมื่อใกล้ถึงคิว',
  },
  booking_confirmed: {
    title: 'ยืนยันคิวเรียบร้อย',
    statusLabel: 'ยืนยันแล้ว',
    color: '#047857',
    footerNote: 'กรุณามาถึงจุดลงทะเบียนล่วงหน้า 10 นาทีก่อนเวลานัดหมาย',
  },
  booking_near_queue: {
    title: 'ใกล้ถึงคิวของคุณแล้ว',
    statusLabel: 'เตรียมตัวเข้ารับบริการ',
    color: '#D97706',
    footerNote: 'อีก 1–2 คิวจะถึงคิวของคุณ กรุณาเตรียมตัวที่บริเวณจุดรอรับบริการ',
  },
  booking_in_service: {
    title: 'ถึงคิวรับบริการแล้ว',
    statusLabel: 'กำลังให้บริการ',
    color: '#0369A1',
    footerNote: 'เชิญเข้ารับบริการตามหมายเลขคิวที่จุดบริการได้เลยครับ',
  },
  booking_completed: {
    title: 'ให้บริการเสร็จสิ้น',
    statusLabel: 'เสร็จสิ้น',
    color: '#334155',
    footerNote: 'ขอบคุณที่ใช้บริการกับ KiuFlow',
  },
  booking_cancelled: {
    title: 'แจ้งยกเลิกคิวบริการ',
    statusLabel: 'ยกเลิกแล้ว',
    color: '#B91C1C',
    footerNote: 'หากต้องการจองเวลาใหม่ สามารถทำรายการผ่านหน้าเว็บไซต์ได้ตลอด 24 ชม.',
  },
};

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  // Baseline Security Headers (iframe-compatible)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // LINE Messaging API Webhook Signature Verification (HMAC-SHA256)
  app.post('/api/line/webhook', express.raw({ type: 'application/json', limit: '256kb' }), (req, res) => {
    const channelSecret = process.env.LINE_CHANNEL_SECRET?.trim() || '';
    if (!channelSecret) {
      res.status(503).json({ error: 'LINE webhook secret not configured' });
      return;
    }

    const signatureHeader = req.headers['x-line-signature'];
    const signature = typeof signatureHeader === 'string' ? signatureHeader : '';
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const expected = crypto.createHmac('sha256', channelSecret).update(rawBody).digest('base64');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      res.status(401).json({ error: 'Invalid LINE signature' });
      return;
    }

    res.status(200).json({ ok: true });
  });

  app.use(express.json({ limit: '256kb' }));
  app.use('/api', rateLimitMiddleware);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'kiuflow-booking-server' });
  });

  // ---------------------------------------------------------------------------
  // LINE Login OAuth 2.0 (Popup-Based Flow for AI Studio iframe environment)
  // ---------------------------------------------------------------------------
  app.get('/api/auth/line/url', (req, res) => {
    const channelId = process.env.LINE_LOGIN_CHANNEL_ID?.trim() || '';
    const channelSecret = process.env.LINE_LOGIN_CHANNEL_SECRET?.trim() || '';
    const baseUrl = getAppBaseUrl(req);
    const redirectUri = `${baseUrl}/api/auth/line/callback`;

    if (!channelId || !channelSecret) {
      res.json({
        configured: false,
        callbackUrl: redirectUri,
      });
      return;
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const state = signOAuthState({ nonce, iat: Date.now(), redirectUri });
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: channelId,
      redirect_uri: redirectUri,
      state,
      scope: 'profile openid',
      nonce,
    });

    res.json({
      configured: true,
      url: `https://access.line.me/oauth2/v2.1/authorize?${params.toString()}`,
      callbackUrl: redirectUri,
    });
  });

  app.get(['/api/auth/line/callback', '/api/auth/line/callback/'], async (req, res) => {
    const channelId = process.env.LINE_LOGIN_CHANNEL_ID?.trim() || '';
    const channelSecret = process.env.LINE_LOGIN_CHANNEL_SECRET?.trim() || '';

    const sendPopupResult = (payload: Record<string, unknown>, messageText: string) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="th">
  <head><meta charset="utf-8"><title>LINE Login</title></head>
  <body style="font-family:sans-serif;padding:24px;text-align:center;color:#0f172a;">
    <p>${messageText}</p>
    <script>
      (function() {
        var data = ${safeJsonForHtml(payload)};
        if (window.opener) {
          window.opener.postMessage(data, '*');
          window.close();
        }
      })();
    </script>
  </body>
</html>`);
    };

    const errParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errParam) {
      sendPopupResult(
        { type: 'LINE_LOGIN_ERROR', error: 'การเข้าสู่ระบบผ่าน LINE ถูกยกเลิก' },
        'ยกเลิกการเชื่อมต่อบัญชี LINE แล้ว คุณสามารถปิดหน้าต่างนี้ได้'
      );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
    const verifiedState = verifyOAuthState(stateParam);

    if (!channelId || !channelSecret || !code || !verifiedState) {
      sendPopupResult(
        { type: 'LINE_LOGIN_ERROR', error: 'ข้อมูลยืนยันตัวตน LINE OAuth ไม่ถูกต้องหรือหมดอายุ' },
        'ไม่สามารถยืนยันตัวตน LINE ได้ กรุณาลองใหม่อีกครั้ง'
      );
      return;
    }

    try {
      const tokenBody = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: verifiedState.redirectUri,
        client_id: channelId,
        client_secret: channelSecret,
      });

      const tokenRes = await fetch('https://api.line.me/oauth2/v2.1/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });

      if (!tokenRes.ok) {
        sendPopupResult(
          { type: 'LINE_LOGIN_ERROR', error: 'ไม่สามารถแลกเปลี่ยนโทเค็นกับ LINE Login ได้' },
          'ไม่สามารถแลกเปลี่ยนโทเค็น LINE ได้ กรุณาตรวจสอบ Callback URL'
        );
        return;
      }

      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      const accessToken = tokenJson.access_token || '';
      if (!accessToken) {
        sendPopupResult(
          { type: 'LINE_LOGIN_ERROR', error: 'ไม่พบ LINE access token' },
          'ไม่พบข้อมูลบัญชี LINE กรุณาลองใหม่อีกครั้ง'
        );
        return;
      }

      const profileRes = await fetch('https://api.line.me/v2/profile', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!profileRes.ok) {
        sendPopupResult(
          { type: 'LINE_LOGIN_ERROR', error: 'ไม่สามารถดึงโปรไฟล์ LINE ได้' },
          'ไม่สามารถดึงโปรไฟล์ LINE ได้ กรุณาลองใหม่อีกครั้ง'
        );
        return;
      }

      const profile = (await profileRes.json()) as {
        userId?: string;
        displayName?: string;
        pictureUrl?: string;
      };

      const lineUserId = sanitizeText(profile.userId, 100);
      const lineDisplayName = sanitizeText(profile.displayName, 120);
      const linePictureUrl = typeof profile.pictureUrl === 'string' && /^https:\/\/profile\.line-scdn\.net\//.test(profile.pictureUrl)
        ? profile.pictureUrl
        : '';

      if (!isValidLineUserId(lineUserId)) {
        sendPopupResult(
          { type: 'LINE_LOGIN_ERROR', error: 'รูปแบบ LINE User ID ไม่ถูกต้อง' },
          'ข้อมูลบัญชี LINE ไม่ถูกต้อง'
        );
        return;
      }

      const lineProfileToken = await new SignJWT({ lineUserId, lineDisplayName })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(SERVER_SIGNING_SECRET);

      sendPopupResult(
        {
          type: 'LINE_LOGIN_SUCCESS',
          profile: {
            lineUserId,
            lineDisplayName,
            linePictureUrl,
            lineProfileToken,
          },
        },
        'เชื่อมต่อบัญชี LINE สำเร็จ หน้าต่างนี้จะปิดโดยอัตโนมัติ'
      );
    } catch {
      sendPopupResult(
        { type: 'LINE_LOGIN_ERROR', error: 'เกิดข้อผิดพลาดในการเชื่อมต่อ LINE Login' },
        'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง'
      );
    }
  });

  // Returns non-secret boolean status of server LINE configuration
  app.get('/api/line/status', (req, res) => {
    const baseUrl = getAppBaseUrl(req);
    res.json({
      channelConfigured: Boolean(process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim()),
      adminRecipientConfigured: Boolean(process.env.LINE_ADMIN_USER_ID?.trim()),
      webhookSecretConfigured: Boolean(process.env.LINE_CHANNEL_SECRET?.trim()),
      lineLoginConfigured: Boolean(
        process.env.LINE_LOGIN_CHANNEL_ID?.trim() && process.env.LINE_LOGIN_CHANNEL_SECRET?.trim()
      ),
      callbackUrl: `${baseUrl}/api/auth/line/callback`,
    });
  });

  // Dispatch LINE alert for a booking event (verified user or admin)
  app.post('/api/line/notify', requireVerifiedAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const eventType = sanitizeText(body.eventType, 40);
    const queueCode = sanitizeText(body.queueCode, 24);
    const serviceName = sanitizeText(body.serviceName, 120);
    const bookingDate = sanitizeText(body.bookingDate, 10);
    const timeSlot = sanitizeText(body.timeSlot, 5);
    const customerName = sanitizeText(body.customerName, 120);
    const customerLineUserId = sanitizeText(body.customerLineUserId, 100);
    const includePrice = Boolean(body.includePrice);
    const servicePrice = typeof body.servicePrice === 'number' && Number.isFinite(body.servicePrice)
      ? Math.max(0, Math.min(1_000_000, body.servicePrice))
      : 0;

    const eventMeta = EVENT_TITLES[eventType];
    if (!eventMeta || !queueCode || !serviceName || !bookingDate || !timeSlot || !customerName) {
      res.status(400).json({ error: 'Invalid booking notification payload' });
      return;
    }

    const priceText = includePrice ? `฿${servicePrice.toLocaleString('th-TH')}` : undefined;
    const textPreview = [
      `[${eventMeta.title}]`,
      `รหัสคิว: ${queueCode}`,
      `บริการ: ${serviceName}`,
      `วัน-เวลา: ${bookingDate} เวลา ${timeSlot} น.`,
      `ลูกค้า: ${customerName}`,
      `สถานะ: ${eventMeta.statusLabel}`,
      priceText ? `ค่าบริการ: ${priceText}` : '',
      eventMeta.footerNote ? `หมายเหตุ: ${eventMeta.footerNote}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const flexMessage = buildBookingFlexPayload({
      title: eventMeta.title,
      accentHex: eventMeta.color,
      queueCode,
      serviceName,
      bookingDate,
      timeSlot,
      customerName,
      statusLabel: eventMeta.statusLabel,
      priceText,
      footerNote: eventMeta.footerNote,
    });

    const result = await dispatchLineMessage({
      textPreview,
      flexMessage,
      customerLineUserId: isValidLineUserId(customerLineUserId) ? customerLineUserId : undefined,
      notifyAdmin: true,
    });

    res.json(result);
  });

  // Admin: Send Daily Booking Summary to LINE
  app.post('/api/line/daily-summary', requireVerifiedAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const date = sanitizeText(body.date, 10);
    const totalBookings = Number(body.totalBookings) || 0;
    const confirmedCount = Number(body.confirmedCount) || 0;
    const completedCount = Number(body.completedCount) || 0;
    const cancelledCount = Number(body.cancelledCount) || 0;
    const revenue = Number(body.revenue) || 0;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD)' });
      return;
    }

    const textPreview = [
      `สรุปผลคิวบริการรายวัน (${date})`,
      `• จองทั้งหมด: ${totalBookings} คิว`,
      `• ยืนยันแล้ว/รอดำเนินการ: ${confirmedCount} คิว`,
      `• ให้บริการเสร็จสิ้น: ${completedCount} คิว`,
      `• ยกเลิก: ${cancelledCount} คิว`,
      `• รายได้ประมาณการ: ฿${revenue.toLocaleString('th-TH')}`,
    ].join('\n');

    const result = await dispatchLineMessage({
      textPreview,
      notifyAdmin: true,
    });

    res.json(result);
  });

  // Admin: Test LINE connection
  app.post('/api/line/test', requireVerifiedAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    const actor = req.caller?.email || 'Admin';
    const textPreview = `ทดสอบการเชื่อมต่อระบบแจ้งเตือน LINE จาก KiuFlow โดย ${sanitizeText(actor, 100)} (${new Date().toLocaleTimeString('th-TH')})`;

    const result = await dispatchLineMessage({
      textPreview,
      notifyAdmin: true,
    });

    res.json(result);
  });

  // Frontend Vite / Static Middleware
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KiuFlow server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
