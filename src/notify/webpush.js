// Web Push (RFC 8030/8291/8292) ohne Fremdbibliothek: VAPID-Signatur (ES256) und aes128gcm-Verschlüsselung.
// Funktioniert mit Chrome/Android (FCM), Firefox (Mozilla Push) und iOS ab 16.4 (Apple, nur als Home-Bildschirm-App).
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');

// Erlaubte Push-Dienste: verhindert, dass beliebige Adressen als „Empfänger“ gespeichert und vom Server aufgerufen werden
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

export function validSubscription(sub, { allowAnyHost = false } = {}) {
  try {
    const u = new URL(sub?.endpoint);
    if (!allowAnyHost && (u.protocol !== 'https:' || !PUSH_HOSTS.some((r) => r.test(u.hostname)))) return false;
    const p = fromB64u(sub.keys?.p256dh); const a = fromB64u(sub.keys?.auth);
    return p.length === 65 && p[0] === 4 && a.length >= 16 && sub.endpoint.length < 2000;
  } catch { return false; }
}

export function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' }); const priv = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), fromB64u(pub.x), fromB64u(pub.y)])), privateKey: priv.d };
}

function vapidKeyObject(publicKey, privateKey) {
  const raw = fromB64u(publicKey);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('VAPID_PUBLIC_KEY ungültig');
  return crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)), d: privateKey } });
}

export function vapidHeader(endpoint, { publicKey, privateKey, subject }, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: vapidKeyObject(publicKey, privateKey), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKey}`;
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// aes128gcm-Verschlüsselung einer Nachricht für ein Abonnement (ein einziger Datensatz)
export function encryptPayload(sub, payload, { salt = crypto.randomBytes(16), ecdh = null } = {}) {
  const uaPublic = fromB64u(sub.keys.p256dh); const authSecret = fromB64u(sub.keys.auth);
  const local = ecdh || crypto.createECDH('prime256v1');
  if (!ecdh) local.generateKeys();
  const asPublic = local.getPublicKey();
  const shared = local.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const enc = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, enc]);
}

// Gegenstück (nur für Tests): entschlüsselt wie ein Browser
export function decryptPayload(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16); const idlen = body[20]; const asPublic = body.subarray(21, 21 + idlen); const enc = body.subarray(21 + idlen);
  const shared = uaEcdh.computeSecret(asPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(enc.subarray(enc.length - 16));
  const out = Buffer.concat([d.update(enc.subarray(0, enc.length - 16)), d.final()]);
  return out.subarray(0, out.lastIndexOf(2)).toString();
}

// Eine Nachricht senden. Ergebnis: { ok, gone } – gone = Abonnement existiert nicht mehr (404/410) und kann gelöscht werden.
export async function sendPush(sub, payload, vapid, { ttl = 6 * 3600, urgency = 'normal', topic, timeoutMs = 15000 } = {}) {
  const body = encryptPayload(sub, payload);
  const headers = {
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency,
    Authorization: vapidHeader(sub.endpoint, vapid),
  };
  if (topic) headers.Topic = topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(sub.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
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
