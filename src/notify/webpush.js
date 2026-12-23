// Web Push (RFC 8030/8291/8292). Verschlüsselung (aes128gcm) und VAPID-Signatur übernimmt die etablierte
// Bibliothek „web-push“ (web-push-libs, Mozilla). Hier nur: Prüfung der Empfänger und Versand mit Zeitlimit
// und Wiederholung. Funktioniert mit Chrome/Android (FCM), Firefox und iOS ab 16.4 (nur Home-Bildschirm-App).
import { createRequire } from 'node:module';
const webpush = createRequire(import.meta.url)('web-push');

// Erlaubte Push-Dienste: verhindert, dass beliebige Adressen als „Empfänger“ gespeichert und vom Server aufgerufen werden
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

export function validSubscription(sub) {
  try {
    const u = new URL(sub?.endpoint);
    if (u.protocol !== 'https:' || !PUSH_HOSTS.some((r) => r.test(u.hostname)) || sub.endpoint.length > 2000) return false;
    const p = Buffer.from(String(sub.keys?.p256dh), 'base64url'); const a = Buffer.from(String(sub.keys?.auth), 'base64url');
    return p.length === 65 && p[0] === 4 && a.length >= 16;
  } catch { return false; }
}

export function generateVapidKeys() { return webpush.generateVAPIDKeys(); }

// Anfrage (Header + verschlüsselter Inhalt) über die Bibliothek erzeugen
export function buildRequest(sub, payload, vapid, { ttl = 6 * 3600, urgency = 'normal', topic } = {}) {
  return webpush.generateRequestDetails({ endpoint: sub.endpoint, keys: sub.keys }, payload, {
    vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    TTL: ttl, urgency, topic: topic ? topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) : undefined,
    contentEncoding: 'aes128gcm',
  });
}

// Eine Nachricht senden. Ergebnis: { ok, gone } – gone = Abonnement existiert nicht mehr (404/410) und kann gelöscht werden.
export async function sendPush(sub, payload, vapid, { ttl, urgency, topic, timeoutMs = 15000, endpointCheck = true } = {}) {
  if (endpointCheck && !validSubscription(sub)) return { ok: false, gone: true, error: 'ungültiger Empfänger' };
  const req = buildRequest(sub, payload, vapid, { ttl, urgency, topic });
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(req.endpoint, { method: req.method, headers: req.headers, body: req.body, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status >= 200 && r.status < 300) return { ok: true };
      if (r.status === 404 || r.status === 410) return { ok: false, gone: true, status: r.status };
      const text = (await r.text().catch(() => '')).slice(0, 200);
      lastErr = new Error(`HTTP ${r.status}${text ? ` – ${text}` : ''}`);
      if (r.status !== 429 && r.status < 500) break; // Anfragefehler: Wiederholen hilft nicht
    } catch (e) { lastErr = e; }
    await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
  }
  return { ok: false, error: lastErr?.message || 'unbekannt' };
}
