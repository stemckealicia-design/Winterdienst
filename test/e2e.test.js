// Ende-zu-Ende-Test der Überwachungspipeline mit nachgebildeten HTTP-Antworten (SIMULIERTE Wetterlage).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = 'TEST:token';
process.env.TELEGRAM_CHAT_IDS = '42';
process.env.DISABLE_SCHEDULER = '1';
// Betriebsart mit Open-Meteo-Schlüssel (Multi-Modell); MET Norway hier aus – der kostenlose Betrieb hat einen eigenen Test
process.env.OPEN_METEO_API_KEY = 'test-key';
process.env.ENABLE_MET_NORWAY = '0';

const sent = [];
let scenario = 'snow';
let failWarnings = false;
const now = Date.now();
const hourStart = Math.floor(now / 3600e3) * 3600;

function openMeteo(url) {
  const models = url.searchParams.get('models').split(',');
  const time = Array.from({ length: 72 }, (_, i) => hourStart + (i - 24) * 3600);
  const hourly = { time };
  for (const m of models) {
    if (m === 'ukmo_seamless') continue; // Modell ohne Daten
    const snowy = scenario === 'snow';
    hourly[`temperature_2m_${m}`] = time.map((_, i) => (snowy && i >= 30 && i < 36 ? -1.5 : 3));
    hourly[`snowfall_${m}`] = time.map((_, i) => (snowy && i >= 30 && i < 36 ? 0.6 : 0));
    hourly[`precipitation_${m}`] = time.map((_, i) => (snowy && i >= 30 && i < 36 ? 0.85 : 0));
    hourly[`dew_point_2m_${m}`] = time.map(() => -2);
    hourly[`soil_temperature_0cm_${m}`] = time.map(() => 2);
  }
  return { latitude: 52.27, longitude: 10.52, elevation: 75, hourly };
}

before(async () => {
  globalThis.fetch = async (input, opts = {}) => {
    const url = new URL(String(input));
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.host === 'customer-api.open-meteo.com') { assert.equal(url.searchParams.get('apikey'), 'test-key'); return json(openMeteo(url)); }
    if (url.host === 'maps.dwd.de') {
      if (failWarnings) return new Response('down', { status: 503 });
      return json({ type: 'FeatureCollection', features: scenario === 'snow' ? [{ properties: { IDENTIFIER: 'W-1', EVENT: 'LEICHTER SCHNEEFALL', SEVERITY: 'Minor', ONSET: new Date(now + 5 * 3600e3).toISOString(), EXPIRES: new Date(now + 14 * 3600e3).toISOString(), HEADLINE: 'Amtliche WARNUNG vor LEICHTEM SCHNEEFALL', STATUS: 'Actual' } }] : [] });
    }
    if (url.host === 'api.brightsky.dev') {
      if (url.pathname === '/alerts' && failWarnings) return new Response('down', { status: 503 });
      if (url.pathname === '/current_weather') return json({ weather: { timestamp: new Date(now).toISOString(), source_id: 1, temperature: 2.5, dew_point: -1, relative_humidity: 75, precipitation_60: 0, condition: 'dry' }, sources: [{ id: 1, station_name: 'Braunschweig', distance: 5000, observation_type: 'synop' }] });
      return json({ weather: [], sources: [] });
    }
    if (url.host === 'api.telegram.org') { sent.push(JSON.parse(opts.body)); return json({ ok: true }); }
    throw new Error(`Unerwarteter Abruf: ${url}`);
  };
});

test('Pipeline: Schneelage wird erkannt, bewertet und per Telegram gemeldet – ohne Doppelmeldung', async () => {
  const db = await import('../src/db.js');
  const monitor = await import('../src/monitor.js');
  db.openDb(':memory:');
  for (const l of db.listLocations()) if (l.id !== 1) db.updateLocation(l.id, { active: false });
  // Nachtruhe für den Test abschalten (sonst hängt das Ergebnis von der Uhrzeit ab)
  db.saveSettings({ quietHours: { enabled: false, start: 22, end: 6 } });

  // Erstlauf mit milder Lage
  scenario = 'mild';
  await monitor.jobModels(); await monitor.jobObservations(); await monitor.jobWarnings();
  assert.equal(db.latestAssessment(1).level, 'green');
  assert.equal(sent.length, 0);

  // Neue Prognose mit Schnee + amtliche Warnung
  scenario = 'snow';
  await monitor.jobModels();
  const a = db.latestAssessment(1);
  assert.equal(a.level, 'red');
  assert.equal(a.families.length, 4, 'vier Familien (UKMO ohne Daten; HARMONIE zählt zu ECMWF)');
  assert.ok(sent.length >= 1);
  const text = sent.map((m) => m.text).join('\n');
  assert.match(text, /Braunschweig/);
  assert.match(text, /Schneefall/);
  assert.match(text, /Dashboard öffnen/);

  const before = sent.length;
  await monitor.jobWarnings();
  if (process.env.DEBUG_E2E) console.log(JSON.stringify(db.listChanges({ locationId: 1 }).map((c) => [c.kind, c.level, c.title])), db.listNotifications(10).map((n) => [n.status, n.kind, n.dedupe_key]), db.activeWarnings(1));
  assert.ok(sent.length === before + 1 && /amtliche Warnung/.test(sent.at(-1).text), 'neue amtliche Warnung gemeldet');
  await monitor.jobWarnings(); await monitor.jobModels();
  assert.equal(sent.length, before + 1, 'keine Wiederholung bei unveränderter Lage');
  assert.ok(db.listChanges({ locationId: 1 }).length >= 2);
});

test('Ausfall der Warnquelle: keine Aufhebung der Warnung, Ausfallmeldung', async () => {
  const db = await import('../src/db.js');
  const monitor = await import('../src/monitor.js');
  failWarnings = true;
  await monitor.jobWarnings();
  assert.equal(db.activeWarnings(1).length, 1, 'Warnung bleibt aktiv, solange keine Daten kommen');
  // Letzten Erfolg künstlich altern lassen
  db.getDb().prepare("UPDATE source_status SET last_success = ? WHERE source = 'warnings'").run(new Date(Date.now() - 2 * 3600e3).toISOString());
  const n = sent.length;
  await monitor.jobHealth();
  assert.equal(sent.length, n + 1);
  assert.match(sent.at(-1).text, /Ausfall: Amtliche DWD-Warnungen/);
  await monitor.jobHealth();
  assert.equal(sent.length, n + 1, 'Ausfall nur einmal gemeldet');
  failWarnings = false;
  await monitor.jobWarnings();
  await monitor.jobHealth();
  assert.match(sent.at(-1).text, /Wiederhergestellt/);
});
