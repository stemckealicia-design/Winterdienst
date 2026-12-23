// Erzeugt ein VAPID-Schlüsselpaar für Web Push. Die Ausgabe in die .env auf dem Server eintragen
// (nie ins Repository). Ein neues Paar meldet alle Geräte ab – sie müssen Push dann erneut aktivieren.
import { generateVapidKeys } from '../src/notify/webpush.js';

const k = generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`);
