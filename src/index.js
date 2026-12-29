import { config } from './config.js';
import { openDb } from './db.js';
import { createApp } from './server.js';
import { startScheduler } from './monitor.js';

openDb();
const app = createApp();
app.listen(config.port, () => {
  console.log(`Winterdienst-Wetterzentrale läuft auf Port ${config.port} – Dashboard: ${config.baseUrl}`);
  if (!config.vapidPublicKey && !config.telegramToken && !config.ntfyUrl) console.warn('WARNUNG: Kein Benachrichtigungskanal konfiguriert (VAPID-Schlüssel für Push: npm run push:keys).');
  else if (config.vapidPublicKey && !/^https:/.test(config.baseUrl)) console.warn('WARNUNG: Push braucht HTTPS – BASE_URL muss mit https:// beginnen.');
  if (!config.adminToken) console.warn('Hinweis: ADMIN_TOKEN nicht gesetzt – Verwaltung (Orte, Schwellen) ist gesperrt.');
  if (config.openMeteoMode === 'noncommercial') console.warn('Hinweis: Kein OPEN_METEO_API_KEY – die freie Open-Meteo-API ist nur für nicht-kommerzielle Nutzung lizenziert.');
});
if (!config.disableScheduler) startScheduler();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { console.log('Beende…'); process.exit(0); });
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
