// Zentrale Konfiguration. Geheimnisse kommen ausschließlich aus Umgebungsvariablen
// (nie aus der Datenbank, nie an den Browser ausgeliefert).
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Minimaler .env-Loader (keine Abhängigkeit nötig)
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = process.env;
const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

export const config = {
  port: Number(env.PORT || 8080),
  baseUrl: (env.BASE_URL || `http://localhost:${env.PORT || 8080}`).replace(/\/$/, ''),
  dbPath: env.DB_PATH || resolve(process.cwd(), 'data/winterdienst.db'),
  timezone: 'Europe/Berlin',

  // Schutz
  adminToken: env.ADMIN_TOKEN || '',
  dashboardUser: env.DASHBOARD_USER || 'winterdienst',
  dashboardPassword: env.DASHBOARD_PASSWORD || '',

  // Benachrichtigung
  telegramToken: env.TELEGRAM_BOT_TOKEN || '',
  telegramChatIds: list(env.TELEGRAM_CHAT_IDS),
  ntfyUrl: env.NTFY_URL || '', // z. B. https://ntfy.sh/<geheimes-topic>
  ntfyToken: env.NTFY_TOKEN || '',
  healthcheckPingUrl: (env.HEALTHCHECK_PING_URL || '').replace(/\/$/, ''), // externer Totmann-Schalter

  // Datenquellen
  openMeteoApiKey: env.OPEN_METEO_API_KEY || '', // Pflicht bei gewerblicher Nutzung (Open-Meteo-Lizenz)
  userAgent: env.HTTP_USER_AGENT || 'winterdienst-wetterzentrale/1.0',

  // Optionale KI-Auswertung der Nachrichten
  anthropicApiKey: env.ANTHROPIC_API_KEY || '',
  anthropicModel: env.ANTHROPIC_MODEL || 'claude-opus-5-5',

  // Scheduler deaktivieren (z. B. für Tests)
  disableScheduler: env.DISABLE_SCHEDULER === '1',
  demoMode: env.DEMO_MODE === '1', // nur scripts/demo.js – simulierte Daten, deutlich gekennzeichnet
};

// Intervalle in Minuten – an tatsächliche Aktualisierungszyklen der Quellen angepasst
export const intervals = {
  warnings: 5,      // DWD-Warnungen (Bright Sky spiegelt DWD-CAP nahezu in Echtzeit)
  observations: 10, // DWD-Stationsmessungen (10-Minuten-Werte)
  radar: 5,         // DWD-Radar RV (5-Minuten-Takt, 2 h Vorhersage)
  models: 30,       // Open-Meteo Multi-Modell (ICON-D2 3-stündlich, ICON-EU/GFS 6/3-stündl., IFS 6-stündl.)
  mosmix: 60,       // DWD MOSMIX (stündlich)
  ensemble: 180,    // Ensemble-Wahrscheinlichkeiten (6–12-stündliche Läufe)
  news: 30,         // Regionale Nachrichten
};

// Ab welchem Alter gilt eine Quelle als veraltet (Minuten)
export const staleAfter = {
  warnings: 30,
  observations: 60,
  radar: 30,
  models: 240,
  mosmix: 240,
  ensemble: 900,
  news: 240,
};

export const defaultSettings = {
  notifyMinLevel: 'orange',                 // ab dieser Stufe wird benachrichtigt
  notifyYellowHazards: ['snow', 'freezing_rain', 'freezing_wet'], // diese Gefahren auch schon bei Gelb melden
  quietHours: { enabled: true, start: 22, end: 6 },
  nightMinLevel: 'red',                     // nachts nur ab dieser Stufe (plus Ausfälle + neue amtl. Warnungen ≥ Orange)
  cooldownHours: 6,                         // gleiche Meldung frühestens nach X Stunden erneut
  earlierStartHours: 2,                     // Gefahrenbeginn um ≥ X h vorgezogen → melden
  snowIncreaseCm: 1,                        // Schneemenge um ≥ X cm gestiegen → melden
  tempDropK: 2,                             // Tiefsttemperatur um ≥ X K gesunken → melden
  snowOrangeCm24h: 1,                       // Schnee ≥ X cm in 24 h → Orange
  snowRedCm12h: 3,                          // Schnee ≥ X cm in 12 h → Rot
  frostThresholdC: 0.5,                     // Luft-/Bodentemperatur ≤ X °C gilt als frostkritisch
  nowcastMinutes: 120,                      // Radar-Vorhersagehorizont
  dailySummaryHour: 16,                     // tägliche Lagezusammenfassung (−1 = aus)
  extraFeeds: [],                           // zusätzliche RSS-Feeds: [{ id, name, url, regional, kind: 'rss' }]
};

export const LEVELS = ['green', 'yellow', 'orange', 'red'];
export const levelIndex = (l) => Math.max(0, LEVELS.indexOf(l));
export const maxLevel = (...ls) => LEVELS[Math.max(0, ...ls.map(levelIndex))];
export const LEVEL_LABEL = {
  green: 'Grün – kein relevantes Risiko',
  yellow: 'Gelb – beobachten',
  orange: 'Orange – Bereitschaft prüfen',
  red: 'Rot – akute Gefahr, Einsatzentscheidung erforderlich',
};
