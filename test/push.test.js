import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import { config } from '../src/config.js';
import * as db from '../src/db.js';
import { generateVapidKeys, encryptPayload, decryptPayload, vapidHeader, validSubscription } from '../src/notify/webpush.js';
import { sendPushAll, channelsConfigured } from '../src/notify/channels.js';
import { certaintyNote, pushBody } from '../src/notify/notifier.js';

db.openDb(':memory:');

// Simuliertes Browser-Abonnement (Schlüssel wie ein echter Browser)
function fakeBrowser(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, sub: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
}

test('Web Push: aes128gcm-Verschlüsselung lässt sich wie im Browser entschlüsseln', () => {
  const b = fakeBrowser('https://fcm.googleapis.com/fcm/send/abc');
  const msg = JSON.stringify({ title: 'Glätte', body: 'Überfrierende Nässe ab 03:00 – ä ö ü' });
  const body = encryptPayload(b.sub, msg);
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(decryptPayload(body, b.ecdh, b.auth), msg);
});

test('Web Push: VAPID-Signatur ist mit dem öffentlichen Schlüssel prüfbar', () => {
  const k = generateVapidKeys();
  const h = vapidHeader('https://web.push.apple.com/abc', { ...k, subject: 'https://winterdienst.example' });
  const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.ok(m);
  assert.equal(m[4], k.publicKey);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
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
  const r = await sendPushAll({ title: 'Braunschweig: Glätte', body: 'Test', level: 'red', url: '/#loc-1' });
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
