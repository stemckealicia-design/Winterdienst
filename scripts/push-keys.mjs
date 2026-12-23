// Erzeugt ein VAPID-Schlüsselpaar für Web Push (P-256, base64url – dasselbe Format wie web-push generateVAPIDKeys).
// Bewusst ohne Abhängigkeiten, damit es bei der Ersteinrichtung vor dem ersten Build läuft.
// Die Ausgabe gehört nur in die .env auf dem Server (nie ins Repository). Ein neues Paar meldet alle Geräte ab.
import crypto from 'node:crypto';

export function vapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' }); const priv = privateKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')]);
  return { publicKey: raw.toString('base64url'), privateKey: priv.d };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const k = vapidKeys();
  console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`);
}
