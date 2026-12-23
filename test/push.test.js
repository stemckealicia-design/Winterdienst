import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import { config } from '../src/config.js';
import * as db from '../src/db.js';
import { generateVapidKeys, buildRequest, validSubscription } from '../src/notify/webpush.js';

// Unabhängige Gegenprobe (RFC 8291, Empfängerseite wie im Browser) – prüft die Ausgabe der Bibliothek
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
function decryptPayload(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16); const idlen = body[20]; const asPublic = body.subarray(21, 21 + idlen); const enc = body.subarray(21 + idlen);
  const ikm = hmac(hmac(authSecret, uaEcdh.computeSecret(asPublic)), Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const d = crypto.createDecipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
  d.setAuthTag(enc.subarray(enc.length - 16));
  const out = Buffer.concat([d.update(enc.subarray(0, enc.length - 16)), d.final()]);
  return out.subarray(0, out.lastIndexOf(2)).toString();
}
import { sendPushAll, channelsConfigured } from '../src/notify/channels.js';
import { certaintyNote, pushBody } from '../src/notify/notifier.js';

db.openDb(':memory:');

// Simuliertes Browser-Abonnement (Schlüssel wie ein echter Browser)
function fakeBrowser(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, sub: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
}

test('Web Push: Verschlüsselung der Bibliothek lässt sich wie im Browser entschlüsseln (RFC 8291)', () => {
  const b = fakeBrowser('https://fcm.googleapis.com/fcm/send/abc');
  const msg = JSON.stringify({ title: 'Glätte', body: 'Überfrierende Nässe ab 03:00 – ä ö ü' });
  const k = generateVapidKeys();
  const req = buildRequest(b.sub, msg, { ...k, subject: 'https://winterdienst.example' }, { urgency: 'high', ttl: 600 });
  assert.equal(req.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(req.headers.Urgency, 'high');
  assert.equal(String(req.headers.TTL), '600');
  assert.equal(decryptPayload(req.body, b.ecdh, b.auth), msg);
});

test('Web Push: VAPID-Signatur (RFC 8292) ist mit dem öffentlichen Schlüssel prüfbar', () => {
  const k = generateVapidKeys();
  const b = fakeBrowser('https://web.push.apple.com/abc');
  const h = buildRequest(b.sub, 'x', { ...k, subject: 'https://winterdienst.example' }).headers.Authorization;
  const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.ok(m, h);
  assert.equal(m[4], k.publicKey);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://winterdienst.example');
  const raw = Buffer.from(k.publicKey, 'base64url');
  const pub = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
});

test('Web Push: nur bekannte Push-Dienste werden als Empfänger akzeptiert', () => {
  const ok = fakeBrowser('https://web.push.apple.com/QGx').sub;
  assert.equal(validSubscription(ok), true);
  assert.equal(validSubscription({ ...ok, endpoint: 'https://evil.example/push' }), false);
  assert.equal(validSubscription({ ...ok, endpoint: 'http://fcm.googleapis.com/x' }), false);
  assert.equal(validSubscription({ ...ok, keys: { p256dh: 'abc', auth: 'x' } }), false);
});

test('Web Push: Versand an alle Geräte, abgemeldete Geräte (410) werden entfernt', async () => {
  const received = [];
  const srv = createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => { received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(req.url === '/gone' ? 410 : 201).end(); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const k = generateVapidKeys(); config.vapidPublicKey = k.publicKey; config.vapidPrivateKey = k.privateKey; config.vapidSubject = 'https://winterdienst.example';
  const a = fakeBrowser(`${base}/ok`); const g = fakeBrowser(`${base}/gone`);
  db.savePushSubscription(a.sub, 'iPhone'); db.savePushSubscription(g.sub, 'Android');
  assert.equal(channelsConfigured().pushDevices, 2);
  const r = await sendPushAll({ title: 'Braunschweig: Glätte', body: 'Test', level: 'red', url: '/#loc-1' }, { endpointCheck: false });
  srv.close();
  assert.equal(r.sent, 1);
  const okReq = received.find((x) => x.url === '/ok');
  assert.equal(okReq.headers.urgency, 'high');
  assert.equal(okReq.headers['content-encoding'], 'aes128gcm');
  const payload = JSON.parse(decryptPayload(okReq.body, a.ecdh, a.auth));
  assert.equal(payload.title, 'Braunschweig: Glätte');
  assert.equal(payload.url, '/#loc-1');
  assert.deepEqual(db.pushDevices().map((d) => d.label), ['iPhone']);
  config.vapidPublicKey = ''; config.vapidPrivateKey = '';
});

test('Push-Text: ohne Link- und Fußzeilen, begrenzt', () => {
  const plain = '🔴 Braunschweig – Rot\n\nGlätte\nBeginn: 03:00\nDashboard öffnen\nEntscheidungshilfe – ersetzt keine Kontrolle vor Ort.';
  assert.equal(pushBody(plain), 'Glätte\nBeginn: 03:00');
});

test('Belastbarkeit: keine sichere Entwarnung und keine Einsatzentscheidung auf dünner Datenbasis', () => {
  const thin = { basis: { independent: 1 }, complete: true };
  const full = { basis: { independent: 4 }, complete: true };
  assert.match(certaintyNote(thin, [{ kind: 'all_clear', level: 'green' }]), /keine sichere Entwarnung/);
  assert.equal(certaintyNote(full, [{ kind: 'all_clear', level: 'green' }]), null);
  assert.match(certaintyNote(thin, [{ kind: 'new', level: 'red', confidence: 'niedrig' }]), /vor Ort bestätigen/);
  assert.match(certaintyNote(full, [{ kind: 'new', level: 'orange', confidence: 'niedrig' }]), /Prognose unsicher/);
  assert.equal(certaintyNote(full, [{ kind: 'new', level: 'red', confidence: 'hoch' }]), null);
  // Amtliche Warnung und Messung sind belastbar
  assert.equal(certaintyNote(thin, [{ kind: 'official_new', level: 'orange' }]), null);
});

test('Web Push: Schlüssel aus npm run push:keys werden von web-push akzeptiert', async () => {
  const { vapidKeys } = await import('../scripts/push-keys.mjs');
  const k = vapidKeys();
  const b = fakeBrowser('https://fcm.googleapis.com/fcm/send/xyz');
  const req = buildRequest(b.sub, 'x', { ...k, subject: 'mailto:test@example.org' });
  assert.match(req.headers.Authorization, /^vapid t=/);
});
