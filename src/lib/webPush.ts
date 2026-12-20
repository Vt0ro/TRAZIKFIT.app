import type { User } from 'firebase/auth';
import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { buildNotificationTargetUrl, type NotificationDeepLinkData } from './notifications';

export type WebPushStatus =
  | 'idle'
  | 'active'
  | 'permission_needed'
  | 'denied'
  | 'unsupported'
  | 'rules_needed'
  | 'error';

export interface VapidInfo {
  publicKey: string;
  persistent: boolean;
}

const LOCAL_SUB_ID_KEY = 'tf_push_sub_id_v1';

let cachedVapid: VapidInfo | null = null;

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function isIOSNonStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua);
  if (!isIOS) return false;
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return !standalone;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hashEndpointToId(endpoint: string): Promise<string> {
  try {
    const enc = new TextEncoder().encode(endpoint);
    const digest = await window.crypto.subtle.digest('SHA-256', enc);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `sub_${hex.slice(0, 32)}`;
  } catch {
    let h = 0;
    for (let i = 0; i < endpoint.length; i++) {
      h = (Math.imul(31, h) + endpoint.charCodeAt(i)) | 0;
    }
    return `sub_${Math.abs(h).toString(36)}`;
  }
}

export async function fetchVapidConfig(force = false): Promise<VapidInfo | null> {
  if (cachedVapid && !force) return cachedVapid;
  try {
    const resp = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { publicKey?: string; persistent?: boolean };
    if (!data.publicKey || typeof data.publicKey !== 'string') return null;
    cachedVapid = {
      publicKey: data.publicKey,
      persistent: Boolean(data.persistent),
    };
    return cachedVapid;
  } catch {
    return null;
  }
}

async function waitForSwRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing && existing.active) return existing;
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 5000)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

function keysMatch(existing: PushSubscription, targetKey: Uint8Array): boolean {
  const existingKey = existing.options?.applicationServerKey;
  if (!existingKey) return false;
  const a = new Uint8Array(existingKey);
  if (a.length !== targetKey.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== targetKey[i]) return false;
  }
  return true;
}

export async function ensurePushSubscription(params: {
  user: User;
  role: 'coach' | 'atleta';
  coachUids: string[];
}): Promise<{ status: WebPushStatus; persistentVapid?: boolean; errorMsg?: string }> {
  const { user, role, coachUids } = params;
  if (!isWebPushSupported()) {
    return { status: 'unsupported' };
  }
  if (!user.emailVerified) {
    return { status: 'error', errorMsg: 'Verifica tu correo para activar alertas externas.' };
  }
  if (window.Notification.permission === 'denied') {
    return { status: 'denied' };
  }
  if (window.Notification.permission !== 'granted') {
    return { status: 'permission_needed' };
  }

  const vapid = await fetchVapidConfig();
  if (!vapid) {
    return { status: 'error', errorMsg: 'No se pudo conectar con el servicio de alertas push.' };
  }

  const reg = await waitForSwRegistration();
  if (!reg) {
    return {
      status: 'error',
      errorMsg: 'El servicio en segundo plano aún se está preparando. Reintenta en unos segundos.',
    };
  }

  try {
    const appServerKey = urlBase64ToUint8Array(vapid.publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !keysMatch(sub, appServerKey)) {
      try {
        await sub.unsubscribe();
      } catch {
        // ignore old unsubscribe errors
      }
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
    }

    const endpoint = sub.endpoint;
    const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'));
    const authKey = arrayBufferToBase64Url(sub.getKey('auth'));
    if (!endpoint || !p256dh || !authKey) {
      return { status: 'error', errorMsg: 'El navegador no devolvió claves push válidas.' };
    }

    const subId = await hashEndpointToId(endpoint);
    const safeCoaches = coachUids.filter((c) => /^[a-zA-Z0-9_-]{1,128}$/.test(c)).slice(0, 10);

    await setDoc(doc(db, 'users', user.uid, 'pushSubs', subId), {
      id: subId,
      endpoint,
      p256dh,
      auth: authKey,
      updatedAt: Date.now(),
      userAgent: (window.navigator.userAgent || '').slice(0, 200),
      role,
      coachUids: safeCoaches,
    });

    try {
      window.localStorage.setItem(LOCAL_SUB_ID_KEY, subId);
    } catch {
      // ignore storage errors
    }

    return { status: 'active', persistentVapid: vapid.persistent };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : String(err || '');
    if (
      code === 'permission-denied' ||
      msg.includes('permission-denied') ||
      msg.includes('Missing or insufficient permissions')
    ) {
      return {
        status: 'rules_needed',
        persistentVapid: vapid.persistent,
        errorMsg:
          'Publica el archivo firestore.rules actualizado en Firebase Console para guardar alertas con la app cerrada.',
      };
    }
    return {
      status: 'error',
      persistentVapid: vapid.persistent,
      errorMsg: 'No se pudo activar la recepción en segundo plano en este dispositivo.',
    };
  }
}

export async function removeCurrentPushSubscription(uid: string | null): Promise<void> {
  if (!isWebPushSupported()) return;
  let storedSubId = '';
  try {
    storedSubId = window.localStorage.getItem(LOCAL_SUB_ID_KEY) || '';
    window.localStorage.removeItem(LOCAL_SUB_ID_KEY);
  } catch {
    // ignore
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      const derivedId = storedSubId || (await hashEndpointToId(sub.endpoint));
      try {
        await sub.unsubscribe();
      } catch {
        // ignore
      }
      if (uid && derivedId) {
        try {
          await deleteDoc(doc(db, 'users', uid, 'pushSubs', derivedId));
        } catch {
          // ignore if offline or signed out
        }
      }
    } else if (uid && storedSubId) {
      try {
        await deleteDoc(doc(db, 'users', uid, 'pushSubs', storedSubId));
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

export async function triggerChatPushNotification(params: {
  senderUser: User;
  recipientRole: 'coach' | 'athlete';
  athleteUid: string;
  title: string;
  body: string;
  tag?: string;
  meta: Omit<NotificationDeepLinkData, 'url'>;
}): Promise<void> {
  try {
    if (!params.senderUser.emailVerified) return;
    const idToken = await params.senderUser.getIdToken();
    const targetUrl = buildNotificationTargetUrl(params.meta);
    await fetch('/api/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        recipientRole: params.recipientRole,
        athleteUid: params.athleteUid,
        title: params.title.slice(0, 90),
        body: params.body.slice(0, 240),
        tag: params.tag || `tf-${params.meta.kind || 'chat_message'}`,
        url: targetUrl,
        kind: params.meta.kind || 'chat_message',
        ...(params.meta.sessionId ? { sessionId: params.meta.sessionId } : {}),
        ...(params.meta.date ? { date: params.meta.date } : {}),
        ...(params.meta.athleteName ? { athleteName: params.meta.athleteName } : {}),
      }),
    });
  } catch {
    // Non-blocking: chat message is already saved in Firestore
  }
}

export async function sendTestWebPush(
  user: User
): Promise<{ sent: number; errorMsg?: string; rulesNeeded?: boolean }> {
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/push/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
    });
    const data = (await resp.json()) as {
      sent?: number;
      error?: string;
      rulesNeeded?: boolean;
    };
    if (!resp.ok) {
      return { sent: 0, errorMsg: data.error || 'Error enviando prueba', rulesNeeded: data.rulesNeeded };
    }
    return { sent: Number(data.sent || 0) };
  } catch {
    return { sent: 0, errorMsg: 'Sin conexión con el servidor de alertas.' };
  }
}
