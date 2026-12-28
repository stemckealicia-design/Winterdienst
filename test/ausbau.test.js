// Update-Freigabe, Datenwachstum, Archiv, Stationsherkunft, SWSMOS-Abdeckung – mit SIMULIERTEN Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'wd-ausbau-'));
process.env.DB_PATH = join(dir, 'w.db');
process.env.DISABLE_SCHEDULER = '1';
const db = await import('../src/db.js');
const { updateInfo, requestUpdate, updateDir } = await import('../src/update.js');
const { compactSeries, appForecast } = await import('../src/archive.js');
const { originOf, chooseStation } = await import('../src/sources/brightsky.js');
const sw = await import('../src/sources/swsmos.js');
db.openDb(process.env.DB_PATH);

test('Update: Freigabe nur für vom Agenten gemeldete Versionen, nicht doppelt', () => {
  assert.throws(() => requestUpdate('a'.repeat(40)), /nicht eingerichtet/);
  mkdirSync(updateDir(), { recursive: true });
  writeFileSync(join(updateDir(), 'available.json'), JSON.stringify({ checkedAt: new Date().toISOString(), installed: 'unknown', head: 'b'.repeat(40), commits: [{ sha: 'b'.repeat(40), date: '2026-12-25T10:00:00Z', subject: 'Neu' }] }));
  assert.equal(updateInfo().available.commits.length, 1);
  assert.throws(() => requestUpdate('c'.repeat(40)), /nicht \(mehr\) verfügbar/);
  assert.throws(() => requestUpdate('x; rm -rf /'), /Ungültige Version/);
  assert.deepEqual(requestUpdate('b'.repeat(40)), { queued: true });
  assert.equal(JSON.parse(readFileSync(join(updateDir(), 'request.json'), 'utf8')).sha, 'b'.repeat(40));
  assert.throws(() => requestUpdate('b'.repeat(40)), /läuft bereits/);
  // hängender Status (> 30 min „läuft“) blockiert nicht dauerhaft
  writeFileSync(join(updateDir(), 'status.json'), JSON.stringify({ attempt_at: new Date(Date.now() - 3600e3).toISOString(), attempt_result: 'running' }));
  assert.equal(updateInfo().running, false);
  assert.equal(updateInfo().lastAttempt.result, 'failed');
});

test('Datenwachstum: Verlauf gedrosselt und schlank, aktuelle Bewertung vollständig', () => {
  const base = Date.parse('2026-12-25T00:00:00Z');
  const mk = (min, level = 'green') => ({ createdAt: new Date(base + min * 60e3).toISOString(), level, complete: true, hazards: [], measured: [], hourly: Array(168).fill({ temp: 1 }), summary: 's' });
  for (let m = 0; m < 60; m++) db.saveAssessment(1, mk(m, m === 31 ? 'yellow' : 'green'));
  const rows = db.getDb().prepare('SELECT created_at, level, payload FROM assessments WHERE location_id = 1 ORDER BY id').all();
  // Einträge bei 0, 15, 30, 31 (Wechsel auf Gelb), 32 (zurück auf Grün), 47 → 6 statt 60
  assert.equal(rows.length, 6);
  assert.ok(!rows.some((r) => JSON.parse(r.payload).hourly), 'Verlauf ohne Stundenreihen');
  assert.equal(db.latestAssessment(1).hourly.length, 168, 'aktuelle Bewertung vollständig');
});

test('Datenwachstum: unveränderte Lieferung aktualisiert nur den Abrufzeitpunkt', async () => {
  db.saveSnapshot(1, 'mosmix', { a: 1 });
  const t1 = db.latestSnapshot(1, 'mosmix').fetchedAt;
  await new Promise((r) => setTimeout(r, 5));
  db.saveSnapshot(1, 'mosmix', { a: 1 });
  const n = db.getDb().prepare("SELECT COUNT(*) AS n FROM snapshots WHERE kind = 'mosmix'").get().n;
  assert.equal(n, 1);
  assert.ok(db.latestSnapshot(1, 'mosmix').fetchedAt > t1);
  db.saveSnapshot(1, 'mosmix', { a: 2 });
  assert.equal(db.getDb().prepare("SELECT COUNT(*) AS n FROM snapshots WHERE kind = 'mosmix'").get().n, 2);
  db.prune(); // läuft inkl. Verdichtung ohne Fehler
});

test('Archiv: kompakte Stundenreihen, eigene Bewertung mit Frostbeginn, Messwerte mit Station', () => {
  const t0 = Date.parse('2026-12-25T00:00:00Z');
  const times = Array.from({ length: 100 }, (_, i) => new Date(t0 + i * 3600e3).toISOString());
  const c = compactSeries({ times, temp: times.map((_, i) => 3 - i * 0.123), dew: times.map(() => null) }, t0 + 5 * 3600e3, 72);
  assert.equal(c.t0, times[4]);
  assert.equal(c.h.length, 74);
  assert.equal(c.temp[0], Math.round((3 - 4 * 0.123) * 10) / 10);
  assert.equal(c.dew, undefined, 'leere Reihen entfallen');
  const a = appForecast({ level: 'orange', complete: true, hazards: [{ hazard: 'freezing_wet', level: 'orange', start: times[6], end: times[9], confidence: 'niedrig', agreement: { detect: 1, available: 1 } }], hourly: times.slice(0, 49).map((t, i) => ({ time: t, temp: 2 - i * 0.5, ground: 3 - i * 0.5 })) });
  assert.equal(a.frostStart, times[4]);
  assert.equal(a.groundFrostStart, times[6]);
  assert.equal(a.hazards[0].agreement, '1/1');
  db.archiveForecast(1, 'app', times[0], a, { replace: true });
  db.archiveForecast(1, 'app', times[0], { ...a, level: 'red' }, { replace: true });
  assert.equal(db.forecastArchive(1, 'app', '2026').length, 1);
  assert.equal(db.forecastArchive(1, 'app', '2026')[0].level, 'red');
  db.archiveObservations(1, [{ time: times[0], payload: { temp: 1.2, station: 'Braunschweig' } }]);
  db.archiveObservations(1, [{ time: times[0], payload: { temp: 1.3, station: 'Braunschweig' } }]);
  assert.equal(db.obsArchive(1, '2026')[0].temp, 1.3);
  assert.equal(db.archiveStats().observations.n, 1);
});

test('Messwerte: Herkunft je Messgröße und Stationswahl mit Höhe', () => {
  const sources = [{ id: 1, station_name: 'Braunschweig', distance: 6000, height: 81, observation_type: 'synop' }, { id: 2, station_name: 'Börßum', distance: 12000, height: 90, observation_type: 'synop' }];
  const o = originOf({ source_id: 1, temperature: 2, dew_point: 1, visibility: 5000, fallback_source_ids: { dew_point: 2 } }, sources, ['temp', 'dew', 'visibility', 'wind']);
  assert.equal(o.temp.name, 'Braunschweig');
  assert.equal(o.dew.name, 'Börßum');
  assert.equal(o.wind, undefined, 'fehlende Werte ohne Herkunft');
  const st = [
    { dwdId: '01', name: 'Brocken', distanceM: 18000, heightM: 1134, type: 'synop' },
    { dwdId: '02', name: 'Harzrand', distanceM: 24000, heightM: 250, type: 'synop' },
    { dwdId: '03', name: 'Alt', distanceM: 2000, heightM: 250, type: 'historical' },
  ];
  const c = chooseStation(st, 260);
  assert.equal(c.name, 'Harzrand');
  assert.equal(c.nearest.name, 'Brocken');
  assert.equal(chooseStation(st, null).name, 'Brocken', 'ohne Ortshöhe zählt nur die Entfernung');
});

test('SWSMOS: Verzeichnis, Katalog, nahe Stationen und Formatprobe (SIMULIERTE Dateien)', async () => {
  assert.equal(sw.indexDate('24-Dec-2026 10:05'), '2026-12-24T10:05:00.000Z');
  assert.equal(sw.coord('52°16\''), 52 + 16 / 60);
  assert.equal(sw.coord('10,53'), 10.53);
  const cat = ['ID;Name;Breite;Länge;Höhe', 'A39-1;Cremlingen A39;52,25;10,65;110', 'A2-7;Braunschweig-Nord A2;52.33;10.52;75', 'X1;Weit weg;48.1;11.5;500'].join('\n');
  const run = ['STATION;ZEIT;TL;TS', 'A39-1;2026122506;1,5;0,4', 'A39-1;2026122507;1,2;-0,2', 'A2-7;2026122506;1,9;1,1', 'X1;2026122506;0;0'].join('\n');
  const f = join(dir, 'run.csv'); writeFileSync(f, run); execFileSync('bzip2', ['-kf', f]);
  const fc = join(dir, 'kat.csv'); writeFileSync(fc, cat); execFileSync('bzip2', ['-kf', fc]);
  const srv = createServer((req, res) => {
    if (req.url === '/swsmos/') { res.end('<html><a href="../">../</a>\n<a href="swsKatalog.csv.bz2">swsKatalog.csv.bz2</a> 24-Dec-2026 06:00  123\n<a href="sws_2026122506.csv.bz2">sws_2026122506.csv.bz2</a> 25-Dec-2026 07:10  456\n'); return; }
    if (req.url === '/swsmos/swsKatalog.csv.bz2') { res.end(readFileSync(`${fc}.bz2`)); return; }
    if (req.url === '/swsmos/sws_2026122506.csv.bz2') { res.end(readFileSync(`${f}.bz2`)); return; }
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}/swsmos/`;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, o) => realFetch(String(url).replace(sw.SWSMOS_BASE, base), o);
  try {
    const r = await sw.checkCoverage([{ id: 1, name: 'Braunschweig', lat: 52.2689, lon: 10.5268, active: true }]);
    assert.equal(r.catalogue.stations, 3);
    assert.equal(r.probe.file, 'sws_2026122506.csv.bz2');
    assert.equal(r.probe.fileDate, '2026-12-25T07:10:00.000Z');
    assert.equal(r.probe.complete, true);
    const near = r.locations[0].stations;
    assert.deepEqual(near.map((s) => s.id), ['A2-7', 'A39-1']);
    assert.equal(near[1].forecastRows, 2);
    assert.equal(near[1].samples.length, 2);
    assert.match(r.probe.head[0], /^STATION;ZEIT/);
  } finally { globalThis.fetch = realFetch; srv.close(); }
});

test('Auswertung: Prognose ↔ Messung, Frostnächte um 17 Uhr (SIMULIERTES Archiv)', async () => {
  const { evaluate, localMs } = await import('../src/evaluation.js');
  const LOC = 7; const H = 3600e3;
  const now = localMs(2026, 11, 20, 12);
  const start = now - 12 * 24 * H;
  // simulierte Messung: Tagesgang, in den Nächten vom 15. und 17.12. Frost, sonst frostfrei
  const temp = (t) => {
    const local = new Date(t + 3600e3); const h = local.getUTCHours(); const day = new Date(t - 10 * 3600e3 + 3600e3).getUTCDate(); // Nacht 18–9 Uhr gehört zum Vortag
    const cold = [15, 17].includes(day) ? -4 : 0;
    return Math.round((3.5 + 3 * Math.cos(((h - 15) / 24) * 2 * Math.PI) + cold) * 10) / 10;
  };
  const rows = [];
  for (let t = Math.floor(start / H) * H; t <= now; t += H) rows.push({ time: new Date(t).toISOString(), payload: { temp: temp(t), precip: 0, station: 'Braunschweig' } });
  db.archiveObservations(LOC, rows);
  // eigene Bewertung stündlich, 1 K zu warm; MOSMIX alle 6 h, 0,5 K zu kalt
  for (let t = Math.floor(start / H) * H; t <= now; t += H) {
    const times = Array.from({ length: 49 }, (_, i) => new Date(t + i * H).toISOString());
    db.archiveForecast(LOC, 'app', new Date(t).toISOString(), { level: 'green', complete: true, hazards: [], series: compactSeries({ times, temp: times.map((x) => temp(Date.parse(x)) + 1) }, t, 48) }, { replace: true });
    if (new Date(t).getUTCHours() % 6 === 3) db.archiveForecast(LOC, 'mosmix', new Date(t).toISOString(), { issued: new Date(t).toISOString(), ...compactSeries({ times, temp: times.map((x) => temp(Date.parse(x)) - 0.5) }, t, 48) });
  }
  const r = evaluate(LOC, { days: 10, now });
  assert.equal(r.sources.app.leads['6–24 h'].bias, 1);
  assert.equal(r.sources.app.leads['6–24 h'].mae, 1);
  assert.equal(r.sources.mosmix.leads['0–6 h'].bias, -0.5);
  assert.ok(r.sources.app.leads['24–48 h'].hours > 100);
  assert.equal(r.sources.metno.runs, 0);
  const n15 = r.nights.find((n) => n.date === '2026-12-15');
  assert.ok(n15.measured.frostHours > 0);
  assert.equal(n15.measured.station, 'Braunschweig');
  assert.equal(n15.coverage, n15.hoursTotal);
  assert.equal(n15.forecasts.mosmix.result, 'hit');
  assert.ok(['hit', 'miss'].includes(n15.forecasts.app.result));
  assert.ok(Date.parse(n15.forecasts.app.issued) <= localMs(2026, 11, 15, 17));
  const n16 = r.nights.find((n) => n.date === '2026-12-16');
  assert.equal(n16.measured.frostHours, 0);
  assert.equal(n16.forecasts.app.result, 'none');
  assert.equal(r.nights[0].date, '2026-12-19', 'neueste Nacht zuerst, laufende Nacht nicht');
});

test('Machbarkeitstest Open-Meteo: Anforderung nur einmal, hängender Lauf gilt als unterbrochen', async () => {
  const { omTestInfo, requestOmTest } = await import('../src/update.js');
  const { rmSync } = await import('node:fs');
  rmSync(join(updateDir(), 'openmeteo-test-request'), { force: true });
  assert.equal(omTestInfo().result, null);
  assert.deepEqual(requestOmTest(), { queued: true });
  assert.ok(existsSync(join(updateDir(), 'openmeteo-test-request')));
  assert.throws(() => requestOmTest(), /läuft bereits/);
  rmSync(join(updateDir(), 'openmeteo-test-request'));
  writeFileSync(join(updateDir(), 'openmeteo-test.json'), JSON.stringify({ status: 'running', startedAt: new Date(Date.now() - 3 * 3600e3).toISOString() }));
  assert.equal(omTestInfo().running, false);
  assert.equal(omTestInfo().result.status, 'failed');
  assert.deepEqual(requestOmTest(), { queued: true });
});
