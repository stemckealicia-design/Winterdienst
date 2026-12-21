// Lagebericht, Rückmeldungen, Radar-Geometrie, Ortssuche – mit SIMULIERTEN Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DISABLE_SCHEDULER = '1';
delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.NTFY_URL;

const db = await import('../src/db.js');
const { buildReport, formatReport, reportDue, berlinClock, createAndSendReport } = await import('../src/report.js');
const { addFeedbackFromBody, validateSettings } = await import('../src/server.js');
const { processRadar, corners } = await import('../src/sources/regionRadar.js');
const { parseCoords } = await import('../src/sources/geocode.js');
const { normalizeMet } = await import('../src/sources/metno.js');
const { parseMosmixKml, unzipFirst, mosmixKmlAsSeries } = await import('../src/sources/mosmixKmz.js');
const { makeZip, mosmixKml } = await import('./helpers.js');

db.openDb(':memory:');
const H = 3600e3;

test('Berichtszeitpunkt: einmal täglich im 60-min-Fenster ab eingestellter Uhrzeit (Ortszeit Berlin)', () => {
  // 21.12.2026 16:05 UTC = 17:05 Berlin (Winterzeit)
  const t = Date.parse('2026-12-21T16:05:00Z');
  assert.deepEqual(berlinClock(t), { date: '2026-12-21', minutes: 17 * 60 + 5 });
  const none = () => false;
  assert.equal(reportDue({ enabled: true, time: '17:00' }, 'evening', t, none), true);
  assert.equal(reportDue({ enabled: true, time: '17:00' }, 'evening', t, () => true), false, 'schon versandt');
  assert.equal(reportDue({ enabled: false, time: '17:00' }, 'evening', t, none), false);
  assert.equal(reportDue({ enabled: true, time: '04:00' }, 'morning', t, none), false);
  assert.equal(reportDue({ enabled: true, time: '17:00' }, 'evening', t + 60 * 60e3, none), false, 'Fenster vorbei');
  // Sommerzeit: 15:30 UTC = 17:30 Berlin
  assert.equal(reportDue({ enabled: true, time: '17:00' }, 'evening', Date.parse('2026-07-01T15:30:00Z'), none), true);
});

test('Abendbericht: Gefahren, Beginn, Unsicherheit, Meldungen, Vorbereitung – kompakt (SIMULIERTE Bewertung)', async () => {
  const now = Date.now();
  const loc = db.listLocations({ activeOnly: true })[0];
  const hourly = Array.from({ length: 48 }, (_, i) => ({ time: new Date(Math.floor(now / H) * H + i * H).toISOString(), temp: i > 6 ? -1 : 2, precip: i > 6 && i < 12 ? 0.6 : 0, snow: i > 6 && i < 12 ? 0.5 : 0, ground: -0.5 }));
  db.saveAssessment(loc.id, {
    createdAt: new Date(now).toISOString(), level: 'orange', complete: true, hourly, dataIssues: [],
    basis: { independent: 3, rating: 'voll', missing: [] },
    hazards: [{ hazard: 'snow', label: 'Schneefall', level: 'orange', start: new Date(now + 7 * H).toISOString(), end: new Date(now + 12 * H).toISOString(), confidence: 'mittel', snow: { median24: 2.5 } }],
    official: [], measured: [],
  });
  const r = buildReport('evening', [loc], { now, news: [{ title: 'Winterdienst rüstet sich für Schneefall', source: 'NDR', temporal: 'future', published_at: new Date(now).toISOString() }, { title: 'Alter Unfall', temporal: 'past' }] });
  assert.equal(r.level, 'orange');
  assert.equal(r.news.length, 1, 'nur zukünftige/aktuelle Meldungen');
  assert.ok(r.prep.some((p) => /Räum/.test(p)));
  const { html } = formatReport(r);
  assert.match(html, /Abendbericht/);
  assert.match(html, /Schneefall ab/);
  assert.match(html, /Erwarteter Gefahrenbeginn/);
  assert.match(html, /Prognosegrundlage:<\/b> 3 unabhängige/);
  assert.match(html, /keine Anweisung/);
  assert.match(html, /kein Ersatz für lokale Kontrollen/);
  assert.ok(html.length < 3500, 'kompakt (Telegram-Limit 4096)');
  const out = await createAndSendReport('evening', { now });
  assert.equal(db.listReports(5)[0].status, 'no_channel');
  assert.ok(out.id);
});

test('Bericht ohne Bewertung: keine stille Entwarnung', () => {
  const loc = db.addLocation({ name: 'Neu (Test)', lat: 52.3, lon: 10.4 });
  const r = buildReport('morning', [loc]);
  assert.match(formatReport(r).html, /keine Bewertung verfügbar – KEINE Entwarnung/);
  db.deleteLocation(loc.id);
});

test('Rückmeldungen: werden gespeichert und ausgewertet, ändern aber KEINE Schwellen', () => {
  const before = JSON.stringify(db.getSettings());
  db.saveChange(1, { kind: 'new', hazard: 'snow', level: 'orange', title: 'Neu: Schneefall', start: '2026-12-20T03:00:00Z' });
  const ch = db.listChanges({ limit: 1 })[0];
  addFeedbackFromBody({ refType: 'change', refId: ch.id, outcome: 'occurred' });
  addFeedbackFromBody({ refType: 'change', refId: ch.id, outcome: 'later', offsetHours: 2 });
  addFeedbackFromBody({ refType: 'change', refId: ch.id, outcome: 'not_occurred', note: 'nur Regen' });
  addFeedbackFromBody({ refType: 'free', locationId: 1, hazard: 'freezing_wet', outcome: 'missed', time: '2026-12-19T05:00:00Z' });
  assert.throws(() => addFeedbackFromBody({ refType: 'change', refId: ch.id, outcome: 'egal' }), /ungültig/);
  const st = db.feedbackStats();
  assert.equal(st.snow.total, 3);
  assert.equal(st.snow.hitRate, 67);
  assert.equal(st.snow.avgOffset.later, 2);
  assert.equal(st.freezing_wet.missed, 1);
  assert.equal(JSON.stringify(db.getSettings()), before, 'Einstellungen unverändert');
});

test('Einstellungen: Berichtszeiten werden geprüft', () => {
  assert.deepEqual(validateSettings({ eveningReport: { enabled: true, time: '18:30' } }).eveningReport, { enabled: true, time: '18:30' });
  assert.equal(validateSettings({ eveningReport: { enabled: true, time: '25:00' } }).eveningReport, undefined);
  assert.equal(validateSettings({ morningReport: { enabled: true, time: '4 Uhr' } }).morningReport, undefined);
});

test('Radar: Gitterecken, Ausrichtungsprüfung, Verdichtung und Zugrichtung (SIMULIERTES Radarbild)', () => {
  const center = { lat: 52.25, lon: 10.5, radiusKm: 50 };
  const w = 100; const hgt = 100;
  const dLat = 50 / 111.32; const dLon = 50 / (111.32 * Math.cos((52.25 * Math.PI) / 180));
  // Polygon-Ecken in beliebiger Reihenfolge
  const geometry = { type: 'Polygon', coordinates: [[[10.5 + dLon, 52.25 - dLat], [10.5 - dLon, 52.25 + dLat], [10.5 + dLon, 52.25 + dLat], [10.5 - dLon, 52.25 - dLat]]] };
  const c = corners(geometry);
  assert.ok(c.nw.lat > c.sw.lat && c.nw.lon < c.ne.lon);
  // Niederschlagsblock zieht nach Osten (x steigt), 10 Zellen in 30 min ≈ 20 km/h
  const t0 = Date.now() - 30 * 60e3;
  const frames = [0, 1, 2, 3, 4, 5, 6].map((k) => ({
    timestamp: new Date(t0 + k * 5 * 60e3).toISOString(), source: 'sim',
    precipitation_5: Array.from({ length: hgt }, (_, y) => Array.from({ length: w }, (_, x) => (y >= 40 && y < 60 && x >= 20 + k * 10 / 6 && x < 35 + k * 10 / 6 ? 30 : 0))),
  }));
  const r = processRadar({ radar: frames, geometry, latlon_position: { x: 49.5, y: 49.5 } }, center);
  assert.equal(r.width, 50); assert.equal(r.flip, false); assert.ok(r.geoCheckKm < 2);
  assert.equal(Buffer.from(r.frames[0].data, 'base64').length, 50 * 50);
  assert.ok(r.motion, 'Zugrichtung bestimmt');
  assert.ok(Math.abs(r.motion.towardsDeg - 90) <= 10, `nach Osten (war ${r.motion.towardsDeg}°)`);
  assert.ok(r.motion.speedKmh >= 12 && r.motion.speedKmh <= 30);
});

test('Ortssuche: Koordinaten werden direkt erkannt, außerhalb Deutschlands abgelehnt', () => {
  assert.deepEqual(parseCoords('52.2689, 10.5268').lat, 52.2689);
  assert.equal(parseCoords('52,27 10,52').lon, 10.52);
  assert.equal(parseCoords('48.8, 2.35'), null);
  assert.equal(parseCoords('Wolfenbüttel'), null);
});

test('MOSMIX-KMZ: entpacken, Kelvin → °C, Glätte-Elemente übernommen (SIMULIERTE Werte)', () => {
  const times = ['2026-12-21T18:00:00.000Z', '2026-12-21T19:00:00.000Z'];
  const kml = mosmixKml(times, { TTT: [273.15, 271.15], Td: [272.15, null], T5cm: [272.65, 270.15], RR1c: [0.4, 0], RRS1c: [0.4, 0], wwF: [10, 0], TG: [270.0, 269.5] });
  const m = parseMosmixKml(unzipFirst(makeZip('x.kml', kml)).toString('latin1'));
  assert.equal(m.stationId, '10348'); assert.equal(m.times.length, 2);
  const s = mosmixKmlAsSeries(m);
  assert.deepEqual(s.temp, [0, -2]); assert.equal(s.dew[1], null);
  assert.equal(s.surf[1], -3); assert.ok(Math.abs(s.snow[0] - 0.28) < 1e-9);
  assert.equal(s.derivedSnow, false); assert.deepEqual(s.dependsOn, ['dwd', 'ecmwf']);
});

test('MET Norway: Zeitreihe normalisiert, Schnee aus Symbol abgeleitet, Familie ECMWF', () => {
  const s = normalizeMet({ properties: { meta: { updated_at: 'x' }, timeseries: [
    { time: '2026-12-21T18:00:00Z', data: { instant: { details: { air_temperature: -1, wind_speed: 5 } }, next_1_hours: { summary: { symbol_code: 'heavysnow' }, details: { precipitation_amount: 1 } } } },
    { time: '2026-12-24T18:00:00Z', data: { instant: { details: { air_temperature: 2 } }, next_6_hours: {} } },
  ] } });
  assert.equal(s.times.length, 1, 'nur stündliche Schritte');
  assert.equal(s.family, 'ecmwf'); assert.equal(s.snow[0], 0.7); assert.equal(s.wind[0], 18);
});
