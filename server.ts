import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  generateVAPIDKeys,
  sendNotification,
  setVapidDetails,
} from 'web-push';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseClientConfig {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseClientConfig;
      return raw || {};
    }
  } catch {
    // ignore and fallback to env vars
  }
  return {};
}

const fbFileConfig = loadFirebaseConfig();
const FIREBASE_PROJECT_ID =
  process.env.VITE_FIREBASE_PROJECT_ID || fbFileConfig.projectId || 'trazikfit-5fafa';
const FIREBASE_API_KEY = process.env.VITE_FIREBASE_API_KEY || fbFileConfig.apiKey || '';

// Load VAPID keys from server env vars; fall back to ephemeral in-memory keys in preview so push works immediately
const envVapidPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
const envVapidPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
const hasPersistentVapid = Boolean(envVapidPublic && envVapidPrivate);
const activeVapid = hasPersistentVapid
  ? { publicKey: envVapidPublic, privateKey: envVapidPrivate }
  : generateVAPIDKeys();

const rawVapidSubject = (process.env.VAPID_SUBJECT || '').trim();
const vapidSubject =
  rawVapidSubject.startsWith('mailto:') || rawVapidSubject.startsWith('https://')
    ? rawVapidSubject
    : 'mailto:admin@trazikfit.app';

setVapidDetails(vapidSubject, activeVapid.publicKey, activeVapid.privateKey);

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_TAG_RE = /^[a-zA-Z0-9_-]{1,80}$/;

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.googleapis.com',
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
  '.push.samsung.com',
  '.push.opera.com',
  '.push.brave.com',
];

function isSafePushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 12 || trimmed.length > 2000) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && host.length > suffix.length
  );
}

function sanitizeRelativeUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  const qIdx = trimmed.indexOf('?');
  const pathPart = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  if (pathPart.includes(':')) return '/';
  return trimmed.slice(0, 250);
}

interface VerifiedUser {
  uid: string;
  emailVerified: boolean;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedUser | null> {
  if (!FIREBASE_API_KEY || !idToken || idToken.length < 20 || idToken.length > 4096) {
    return null;
  }
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; emailVerified?: boolean; disabled?: boolean }>;
    };
    const u = data.users?.[0];
    if (!u || !u.localId || u.disabled) return null;
    return {
      uid: u.localId,
      emailVerified: Boolean(u.emailVerified),
    };
  } catch {
    return null;
  }
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  arrayValue?: { values?: FirestoreValue[] };
}

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}

function extractStringArray(field?: FirestoreValue): string[] {
  const vals = field?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals
    .map((v) => (typeof v?.stringValue === 'string' ? v.stringValue : ''))
    .filter((s) => SAFE_ID_RE.test(s));
}

async function firestoreGetDoc(
  docPath: string,
  idToken: string
): Promise<{ status: number; doc: FirestoreDocument | null }> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/(default)/documents/${docPath}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resp.ok) {
    return { status: resp.status, doc: null };
  }
  const doc = (await resp.json()) as FirestoreDocument;
  return { status: resp.status, doc };
}

async function firestoreListDocs(
  collectionPath: string,
  idToken: string
): Promise<{ status: number; docs: FirestoreDocument[] }> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/(default)/documents/${collectionPath}?pageSize=50`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resp.ok) {
    return { status: resp.status, docs: [] };
  }
  const data = (await resp.json()) as { documents?: FirestoreDocument[] };
  return { status: resp.status, docs: Array.isArray(data.documents) ? data.documents : [] };
}

interface ParsedSub {
  id: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

function parsePushSubDoc(d: FirestoreDocument): ParsedSub | null {
  const f = d.fields || {};
  const id = f.id?.stringValue || '';
  const endpoint = f.endpoint?.stringValue || '';
  const p256dh = f.p256dh?.stringValue || '';
  const authKey = f.auth?.stringValue || '';
  if (!SAFE_ID_RE.test(id)) return null;
  if (!isSafePushEndpoint(endpoint)) return null;
  if (p256dh.length < 16 || p256dh.length > 300) return null;
  if (authKey.length < 8 || authKey.length > 200) return null;
  return {
    id,
    endpoint,
    keys: {
      p256dh,
      auth: authKey,
    },
  };
}

// In-memory sliding-window rate limiter per verified uid
const rateBuckets = new Map<string, number[]>();

function checkRateLimit(key: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const list = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxPerMinute) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (!v.length || now - v[v.length - 1] >= windowMs) {
        rateBuckets.delete(k);
      }
    }
  }
  return true;
}

async function deliverPushBatch(
  subs: ParsedSub[],
  payloadObj: Record<string, unknown>
): Promise<{ sent: number; failed: number; expiredIds: string[] }> {
  const uniqueSubs = new Map<string, ParsedSub>();
  for (const s of subs) {
    uniqueSubs.set(s.endpoint, s);
  }
  const payload = JSON.stringify(payloadObj);
  let sent = 0;
  let failed = 0;
  const expiredIds: string[] = [];

  await Promise.all(
    Array.from(uniqueSubs.values()).map(async (sub) => {
      try {
        await sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
          },
          payload,
          {
            TTL: 60 * 60 * 24,
            urgency: 'high',
          }
        );
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id);
        } else {
          failed += 1;
        }
      }
    })
  );

  return { sent, failed, expiredIds };
}

function extractBearerToken(req: Request): string {
  const raw = req.headers.authorization || '';
  if (!raw.startsWith('Bearer ')) return '';
  return raw.slice(7).trim();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      publicKey: activeVapid.publicKey,
      persistent: hasPersistentVapid,
    });
  });

  app.post('/api/push/send', async (req: Request, res: Response) => {
    try {
      const idToken = extractBearerToken(req);
      const user = await verifyFirebaseIdToken(idToken);
      if (!user) {
        res.status(401).json({ error: 'Sesión no válida.' });
        return;
      }
      if (!user.emailVerified) {
        res.status(403).json({ error: 'Verifica tu correo electrónico para enviar alertas.' });
        return;
      }
      if (!checkRateLimit(`send:${user.uid}`, 30)) {
        res.status(429).json({ error: 'Demasiadas notificaciones seguidas.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const recipientRole = body.recipientRole === 'coach' ? 'coach' : 'athlete';
      const athleteUid = typeof body.athleteUid === 'string' ? body.athleteUid.trim() : '';
      const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';
      const rawBody = typeof body.body === 'string' ? body.body.trim() : '';
      const rawTag = typeof body.tag === 'string' ? body.tag.trim() : '';
      const rawUrl = sanitizeRelativeUrl(body.url);
      const rawKind =
        body.kind === 'chat_message' || body.kind === 'plan_change' || body.kind === 'session_done'
          ? body.kind
          : 'chat_message';
      const rawSessionId =
        typeof body.sessionId === 'string' && SAFE_ID_RE.test(body.sessionId.trim())
          ? body.sessionId.trim()
          : undefined;
      const rawDate =
        typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())
          ? body.date.trim()
          : undefined;
      const rawAthleteName =
        typeof body.athleteName === 'string' ? body.athleteName.trim().slice(0, 80) : undefined;

      if (!rawTitle || !rawBody) {
        res.status(400).json({ error: 'Faltan título o mensaje.' });
        return;
      }

      const title = rawTitle.slice(0, 90);
      const msgBody = rawBody.slice(0, 240);
      const tag = SAFE_TAG_RE.test(rawTag) ? rawTag : `tf-${rawKind}`;

      const targetUids: string[] = [];

      if (recipientRole === 'athlete') {
        if (!SAFE_ID_RE.test(athleteUid)) {
          res.status(400).json({ error: 'Atleta inválido.' });
          return;
        }
        // Verify coach-athlete link via Firestore REST with the caller's own ID token
        const athRes = await firestoreGetDoc(`users/${encodeURIComponent(athleteUid)}`, idToken);
        if (athRes.status === 403) {
          res.status(403).json({ error: 'Sin permiso para notificar a este atleta.' });
          return;
        }
        if (athRes.status !== 200 || !athRes.doc) {
          res.status(404).json({ error: 'Atleta no encontrado.' });
          return;
        }
        const coaches = extractStringArray(athRes.doc.fields?.coaches);
        if (!coaches.includes(user.uid)) {
          res.status(403).json({ error: 'El atleta no está vinculado a tu cuenta.' });
          return;
        }
        targetUids.push(athleteUid);
      } else {
        // Athlete notifying their own linked coach(es)
        const meRes = await firestoreGetDoc(`users/${encodeURIComponent(user.uid)}`, idToken);
        if (meRes.status !== 200 || !meRes.doc) {
          res.status(404).json({ error: 'Perfil de atleta no encontrado.' });
          return;
        }
        const coaches = extractStringArray(meRes.doc.fields?.coaches).slice(0, 10);
        for (const cUid of coaches) {
          if (cUid !== user.uid) targetUids.push(cUid);
        }
      }

      if (!targetUids.length) {
        res.json({ sent: 0, failed: 0, expiredIds: [], persistentVapid: hasPersistentVapid });
        return;
      }

      const collectedSubs: ParsedSub[] = [];
      let rulesDenied = false;

      for (const tUid of targetUids) {
        const listRes = await firestoreListDocs(
          `users/${encodeURIComponent(tUid)}/pushSubs`,
          idToken
        );
        if (listRes.status === 403) {
          rulesDenied = true;
          continue;
        }
        for (const d of listRes.docs) {
          const parsed = parsePushSubDoc(d);
          if (parsed) collectedSubs.push(parsed);
        }
      }

      if (!collectedSubs.length) {
        res.json({
          sent: 0,
          failed: 0,
          expiredIds: [],
          rulesNeeded: rulesDenied,
          persistentVapid: hasPersistentVapid,
        });
        return;
      }

      const result = await deliverPushBatch(collectedSubs, {
        title,
        body: msgBody,
        tag,
        data: {
          url: rawUrl,
          kind: rawKind,
          ...(rawSessionId ? { sessionId: rawSessionId } : {}),
          ...(rawDate ? { date: rawDate } : {}),
          ...(rawAthleteName ? { athleteName: rawAthleteName } : {}),
        },
      });

      res.json({
        ...result,
        rulesNeeded: rulesDenied,
        persistentVapid: hasPersistentVapid,
      });
    } catch {
      res.status(500).json({ error: 'Error interno al enviar la notificación push.' });
    }
  });

  app.post('/api/push/test', async (req: Request, res: Response) => {
    try {
      const idToken = extractBearerToken(req);
      const user = await verifyFirebaseIdToken(idToken);
      if (!user || !user.emailVerified) {
        res.status(401).json({ error: 'Inicia sesión con tu correo verificado.' });
        return;
      }
      if (!checkRateLimit(`test:${user.uid}`, 5)) {
        res.status(429).json({ error: 'Espera un momento antes de enviar otra prueba.' });
        return;
      }
      const listRes = await firestoreListDocs(
        `users/${encodeURIComponent(user.uid)}/pushSubs`,
        idToken
      );
      if (listRes.status === 403) {
        res.status(403).json({
          error: 'Actualiza firestore.rules en Firebase Console para habilitar pushSubs.',
          rulesNeeded: true,
        });
        return;
      }
      const subs = listRes.docs
        .map(parsePushSubDoc)
        .filter((s): s is ParsedSub => Boolean(s));
      if (!subs.length) {
        res.json({ sent: 0, failed: 0, expiredIds: [], persistentVapid: hasPersistentVapid });
        return;
      }
      const result = await deliverPushBatch(subs, {
        title: 'TrazikFit',
        body: '¡Notificación externa activa! Recibirás mensajes incluso con la app cerrada.',
        tag: 'tf-test-push',
        data: {
          url: '/?open=chat',
          kind: 'chat_message',
        },
      });
      res.json({ ...result, persistentVapid: hasPersistentVapid });
    } catch {
      res.status(500).json({ error: 'No se pudo enviar la prueba push.' });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Ruta API no encontrada.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response, next: NextFunction) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        next();
      }
    });
  }

  const port = isProd ? Number(process.env.PORT) || 3000 : 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(
      `TrazikFit server listening on http://0.0.0.0:${port} (vapidPersistent=${hasPersistentVapid})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start TrazikFit server:', err);
  process.exit(1);
});
