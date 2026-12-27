// Kostenloser Basisbetrieb (nur DWD + MET Norway, kein Open-Meteo) – SIMULIERTE Wetterlage über nachgebildete HTTP-Antworten.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = 'TEST:token';
process.env.TELEGRAM_CHAT_IDS = '42';
process.env.DISABLE_SCHEDULER = '1';
delete process.env.OPEN_METEO_API_KEY;
delete process.env.OPEN_METEO_NONCOMMERCIAL;
process.env.ENABLE_MET_NORWAY = '1';
// helpers.js lädt config.js – deshalb erst NACH dem Setzen der Umgebungsvariablen importieren
const { makeZip, mosmixKml } = await import('./helpers.js');

const sent = []; const calls = [];
const now = Date.now();
const h0 = Math.floor(now / 3600e3) * 3600e3;
const times = Array.from({ length: 72 }, (_, i) => new Date(h0 + (i + 1) * 3600e3).toISOString());
let metDown = false;
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const DB_FILE = join(mkdtempSync(join(tmpdir(), 'wd-')), 'test.db');

// Szenario: ab +6 h gefrierender Regen laut MOSMIX (wwF 70 %, 0,6 mm/h bei −0,5 °C), MET Norway sieht nur Regen bei +1 °C
const ice = (i) => i >= 5 && i < 10;
const kml = mosmixKml(times, {
  TTT: times.map((_, i) => (ice(i) ? 272.65 : 275.15)), Td: times.map(() => 271.15), T5cm: times.map((_, i) => (ice(i) ? 271.9 : 274)),
  RR1c: times.map((_, i) => (ice(i) ? 0.6 : 0)), wwF: times.map((_, i) => (ice(i) ? 70 : 0)), wwS: times.map(() => 0), RRS1c: times.map(() => 0), R101: times.map((_, i) => (ice(i) ? 80 : 5)),
});
const metJson = { properties: { meta: { updated_at: new Date(now).toISOString() }, timeseries: times.map((t, i) => ({ time: t, data: { instant: { details: { air_temperature: 1, dew_point_temperature: -2, relative_humidity: 80, wind_speed: 3, cloud_area_fraction: 90 } }, next_1_hours: { summary: { symbol_code: ice(i) ? 'rain' : 'cloudy' }, details: { precipitation_amount: ice(i) ? 0.5 : 0 } } } })) } };

before(() => {
  globalThis.fetch = async (input, opts = {}) => {
    const url = new URL(String(input)); calls.push(url.host);
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.host.includes('open-meteo')) throw new Error('Open-Meteo darf im kostenlosen Betrieb nicht abgefragt werden');
    if (url.host === 'opendata.dwd.de') { assert.match(url.pathname, /MOSMIX_L\/single_stations\/10348\/kml\/MOSMIX_L_LATEST_10348\.kmz$/); return new Response(makeZip('MOSMIX_L_LATEST_10348.kml', kml)); }
    if (url.host === 'api.met.no') { if (metDown) return new Response('x', { status: 503 }); assert.ok(opts.headers['User-Agent'], 'User-Agent Pflicht'); return json(metJson); }
    if (url.host === 'maps.dwd.de') return json({ type: 'FeatureCollection', features: [] });
    if (url.host === 'api.brightsky.dev') {
      if (url.pathname === '/current_weather') return json({ weather: { timestamp: new Date(now).toISOString(), source_id: 1, temperature: 2, dew_point: -1, precipitation_60: 0, condition: 'dry' }, sources: [{ id: 1, station_name: 'Braunschweig', observation_type: 'synop' }] });
      if (url.pathname === '/weather') return json({ weather: [{ timestamp: times[0], source_id: 2, temperature: 2, precipitation: 0, condition: 'dry' }], sources: [{ id: 2, observation_type: 'forecast', station_name: 'BRAUNSCHWEIG', wmo_station_id: '10348' }] });
      return json({});
    }
    if (url.host === 'api.telegram.org') { sent.push(JSON.parse(opts.body)); return json({ ok: true }); }
    throw new Error(`Unerwarteter Abruf: ${url}`);
  };
});

test('Kostenloser Betrieb: MOSMIX-KMZ + MET Norway, Eisregen erkannt, Sicherheit ehrlich niedrig', async () => {
  const db = await import('../src/db.js');
  const monitor = await import('../src/monitor.js');
  db.openDb(DB_FILE);
  for (const l of db.listLocations()) if (l.id !== 1) db.updateLocation(l.id, { active: false });
  assert.equal(monitor.sourcePlan().mode, 'off');
  assert.equal(monitor.sourcePlan().primary, 'mosmix');
  await monitor.jobModels(); // darf nichts abrufen
  assert.ok(!calls.some((h) => h.includes('open-meteo')));
  await monitor.jobWarnings(); await monitor.jobObservations(); await monitor.jobMetNorway(); await monitor.jobMosmix();
  const a = db.latestAssessment(1);
  const fr = a.hazards.find((h) => h.hazard === 'freezing_rain');
  assert.ok(fr, 'Eisregen aus MOSMIX (wwF) erkannt');
  assert.ok(['orange', 'red'].includes(fr.level), `Stufe bleibt trotz dünner Datenbasis erhalten (war ${fr.level})`);
  assert.equal(fr.confidence, 'niedrig', 'nur abhängige/eine unabhängige Quelle → niedrige Sicherheit');
  assert.equal(a.basis.independent, 1, 'MOSMIX zählt neben MET Norway (ECMWF) nicht als unabhängig');
  assert.equal(a.basis.rating, 'stark eingeschränkt');
  assert.ok(a.complete, 'vollständig im Sinne der Betriebsart (Warnungen + Hauptprognose aktuell)');
  assert.ok(a.limits.some((d) => /unabhängige Prognosequelle/.test(d)), 'Einschränkung der Betriebsart als Datenbasis');
  assert.ok(!a.dataIssues.some((d) => /unabhängige Prognosequelle/.test(d)), 'kein „Daten fehlen“ bei vollständigen Daten');
  assert.ok(sent.some((m) => /Eisregen/.test(m.text)), 'Meldung versandt');
  assert.equal(a.models.find((m) => m.model === 'mosmix').label, 'MOSMIX (DWD)');
});

test('Kostenloser Betrieb: Open-Meteo gilt nie als ausgefallen, Ausfall von MET Norway löst keinen Alarm aus', async () => {
  const db = await import('../src/db.js');
  const monitor = await import('../src/monitor.js');
  metDown = true;
  await monitor.jobMetNorway();
  db.getDb().prepare("UPDATE source_status SET last_success = ? WHERE source = 'metno'").run(new Date(now - 6 * 3600e3).toISOString());
  const n = sent.length;
  await monitor.jobHealth();
  assert.equal(sent.length, n, 'keine Ausfallmeldung für optionale/abgeschaltete Quellen');
  const h = monitor.sourceHealth(1);
  assert.ok(!('models' in h), 'Open-Meteo erscheint nicht als Quelle');
  // MOSMIX als Hauptprognose ausgefallen → Ausfallmeldung
  db.getDb().prepare("UPDATE source_status SET last_success = ? WHERE source = 'mosmix'").run(new Date(now - 6 * 3600e3).toISOString());
  await monitor.jobHealth();
  assert.match(sent.at(-1).text, /Ausfall: DWD MOSMIX/);
});

test('Neustart: Zustand bleibt erhalten, keine Doppelmeldungen nach Neustart', async () => {
  const db = await import('../src/db.js');
  const monitor = await import('../src/monitor.js');
  metDown = false;
  const levelBefore = db.latestAssessment(1).level;
  const n = sent.length;
  db.getDb().close();
  db.openDb(DB_FILE); // Neustart: Datenbank neu öffnen (Datei bleibt)
  assert.equal(db.latestAssessment(1).level, levelBefore, 'letzte Bewertung nach Neustart vorhanden');
  await monitor.jobWarnings(); await monitor.jobObservations(); await monitor.jobMetNorway(); await monitor.jobMosmix();
  const relevant = sent.slice(n).filter((m) => !/Wiederhergestellt/.test(m.text));
  assert.equal(relevant.length, 0, `keine erneute Gefahrenmeldung nach Neustart (${relevant.map((m) => m.text.slice(0, 60)).join(' | ')})`);
});
