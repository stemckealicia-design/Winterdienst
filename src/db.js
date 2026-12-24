import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config, defaultSettings } from './config.js';

let db;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  postcode TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS source_status (
  source TEXT NOT NULL,
  location_id INTEGER NOT NULL DEFAULT 0,
  last_attempt TEXT, last_success TEXT, last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  data_time TEXT,
  outage_notified INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source, location_id)
);
CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL,
  kind TEXT NOT NULL,             -- models | mosmix | observations | radar | ensemble
  fetched_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snap ON snapshots(location_id, kind, fetched_at);
CREATE TABLE IF NOT EXISTS assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  level TEXT NOT NULL,
  complete INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assess ON assessments(location_id, created_at);
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  hazard TEXT,
  level TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_changes ON changes(location_id, created_at);
CREATE TABLE IF NOT EXISTS warnings (
  id TEXT NOT NULL,
  location_id INTEGER NOT NULL,
  event TEXT, event_code TEXT, severity TEXT, level TEXT,
  onset TEXT, expires TEXT,
  headline TEXT, description TEXT, instruction TEXT,
  source TEXT,
  first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, ended_at TEXT,
  PRIMARY KEY (id, location_id)
);
CREATE TABLE IF NOT EXISTS news (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT,
  feed TEXT,
  published_at TEXT,
  first_seen TEXT NOT NULL,
  regions TEXT NOT NULL DEFAULT '[]',
  terms TEXT NOT NULL DEFAULT '[]',
  temporal TEXT,
  cluster TEXT,
  summary TEXT,
  ai INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_news_pub ON news(published_at);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  location_id INTEGER,
  dedupe_key TEXT NOT NULL,
  level TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL,           -- sent | failed | deferred | suppressed | no_channel
  channels TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_notif_key ON notifications(dedupe_key, created_at);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,             -- evening | morning | manual
  for_date TEXT NOT NULL,         -- Berliner Kalenderdatum YYYY-MM-DD
  created_at TEXT NOT NULL,
  level TEXT NOT NULL,
  text TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports ON reports(kind, for_date);
-- Manuelle Rückmeldungen zur Prognosequalität (nur Auswertung, KEINE automatische Schwellenanpassung)
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  location_id INTEGER,
  ref_type TEXT NOT NULL,         -- change | warning | free
  ref_id TEXT,
  hazard TEXT,
  level TEXT,
  predicted_start TEXT,
  outcome TEXT NOT NULL,          -- occurred | not_occurred | earlier | later | missed
  offset_hours REAL,
  note TEXT,
  snapshot TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_feedback ON feedback(created_at);
-- Push-Empfänger (Geräte). Endpunkte und Schlüssel verlassen den Server nie (keine API gibt sie aus).
-- Jeweils vollständige aktuelle Bewertung je Ort (wird laufend überschrieben). Der Verlauf in „assessments“
-- ist gedrosselt (Änderung oder alle 15 min) und schlank (ohne Stundenreihen) – siehe saveAssessment.
CREATE TABLE IF NOT EXISTS assessment_latest (
  location_id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
-- Prognosearchiv (dauerhaft): je Ort und Quelle ein Eintrag je Prognoselauf (MOSMIX, MET Norway, SWSMOS)
-- bzw. je Stunde für die eigene Bewertung („app“: Stufe, Gefahrenfenster, Frostbeginn, Stundenwerte 48 h).
CREATE TABLE IF NOT EXISTS forecast_archive (
  location_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  run TEXT NOT NULL,
  created_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (location_id, source, run)
);
-- Messarchiv (dauerhaft): stündliche Messwerte je Ort mit Herkunftsstation
CREATE TABLE IF NOT EXISTS obs_archive (
  location_id INTEGER NOT NULL,
  time TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (location_id, time)
);
-- Interne Merker (z. B. einmalige Umstellungen, letzte Verdichtung)
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  last_ok TEXT,
  last_error TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0
);
`;

export const DEFAULT_LOCATIONS = [
  { name: 'Braunschweig', lat: 52.2689, lon: 10.5268, postcode: '38100', active: 1 },
  { name: 'Wolfenbüttel', lat: 52.1622, lon: 10.5372, postcode: '38300', active: 1 },
  { name: 'Salzgitter', lat: 52.1548, lon: 10.3335, postcode: '38226', active: 1 },
  { name: 'Wolfsburg', lat: 52.4227, lon: 10.7865, postcode: '38440', active: 0 },
  { name: 'Peine', lat: 52.3203, lon: 10.2336, postcode: '31224', active: 0 },
  { name: 'Gifhorn', lat: 52.4777, lon: 10.5511, postcode: '38518', active: 0 },
  { name: 'Hannover', lat: 52.3759, lon: 9.732, postcode: '30159', active: 0 },
  { name: 'Goslar (Harz)', lat: 51.9059, lon: 10.4289, postcode: '38640', active: 0 },
];

export function openDb(path = config.dbPath) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const count = db.prepare('SELECT COUNT(*) AS n FROM locations').get().n;
  if (count === 0) {
    const ins = db.prepare('INSERT INTO locations (name, lat, lon, postcode, active) VALUES (?,?,?,?,?)');
    for (const l of DEFAULT_LOCATIONS) ins.run(l.name, l.lat, l.lon, l.postcode, l.active);
  }
  migrateAssessments();
  return db;
}

export const getDb = () => db;
export function getMeta(key) { return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null; }
export function setMeta(key, value) { db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)); }

// Felder, die nur die aktuelle Anzeige braucht – im Verlauf entbehrlich (Stundenreihen stehen im Prognosearchiv)
const HEAVY = ['hourly', 'daily', 'models', 'health', 'sun', 'families', 'current', 'nowcast', 'plan', 'modelsFetchedAt'];
const slim = (a) => Object.fromEntries(Object.entries(a).filter(([k]) => !HEAVY.includes(k)));
const hazardSig = (a) => JSON.stringify([a.level, !!a.complete, ...(a.hazards || []).map((h) => [h.hazard, h.level, h.start]), ...(a.measured || []).map((m) => [m.hazard, m.level])]);

// Einmalige Umstellung bestehender Daten: aktuelle Bewertung übernehmen, alten Verlauf auf 15-Minuten-Raster
// verdichten und verschlanken. Stufenwechsel bleiben zusätzlich in „changes“ erhalten.
function migrateAssessments() {
  if (getMeta('assessments_v2')) return;
  db.exec(`INSERT OR IGNORE INTO assessment_latest (location_id, created_at, payload)
    SELECT location_id, created_at, payload FROM assessments WHERE id IN (SELECT MAX(id) FROM assessments GROUP BY location_id)`);
  db.exec(`DELETE FROM assessments WHERE id NOT IN (
    SELECT MAX(id) FROM assessments GROUP BY location_id, substr(created_at, 1, 13), CAST(substr(created_at, 15, 2) AS INTEGER) / 15, level, complete)`);
  db.prepare(`UPDATE assessments SET payload = json_remove(payload, ${HEAVY.map((k) => `'$.${k}'`).join(', ')}) WHERE json_valid(payload)`).run();
  setMeta('assessments_v2', new Date().toISOString());
  setMeta('vacuum_due', '1');
}
export const nowIso = () => new Date().toISOString();
const parse = (s, d = null) => { try { return JSON.parse(s); } catch { return d; } };

// ---------- Orte ----------
// Konsistente Kopie der Datenbank (auch im laufenden Betrieb), z. B. für den Download einer Sicherung
export function backupTo(file) { db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`); }

export function listLocations({ activeOnly = false } = {}) {
  const rows = db.prepare(`SELECT * FROM locations ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY id`).all();
  return rows.map((r) => ({ ...r, active: !!r.active, meta: parse(r.meta, {}) }));
}
export function getLocation(id) {
  const r = db.prepare('SELECT * FROM locations WHERE id = ?').get(id);
  return r ? { ...r, active: !!r.active, meta: parse(r.meta, {}) } : null;
}
export function addLocation({ name, lat, lon, postcode = null, active = true }) {
  const r = db.prepare('INSERT INTO locations (name, lat, lon, postcode, active) VALUES (?,?,?,?,?)')
    .run(name, lat, lon, postcode, active ? 1 : 0);
  return getLocation(Number(r.lastInsertRowid));
}
export function updateLocation(id, patch) {
  const loc = getLocation(id);
  if (!loc) return null;
  const n = { ...loc, ...patch, meta: { ...loc.meta, ...(patch.meta || {}) } };
  db.prepare('UPDATE locations SET name=?, lat=?, lon=?, postcode=?, active=?, meta=? WHERE id=?')
    .run(n.name, n.lat, n.lon, n.postcode, n.active ? 1 : 0, JSON.stringify(n.meta), id);
  return getLocation(id);
}
export function deleteLocation(id) {
  db.prepare('DELETE FROM locations WHERE id = ?').run(id);
}

// ---------- Einstellungen ----------
export function getSettings() {
  const out = structuredClone(defaultSettings);
  for (const { key, value } of db.prepare('SELECT key, value FROM settings').all()) {
    if (key in out) out[key] = parse(value, out[key]);
  }
  return out;
}
export function saveSettings(patch) {
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(patch)) if (k in defaultSettings) up.run(k, JSON.stringify(v));
  return getSettings();
}

// ---------- Quellenstatus ----------
export function markSource(source, locationId, ok, { error = null, dataTime = null } = {}) {
  const t = nowIso();
  db.prepare(`INSERT INTO source_status (source, location_id, last_attempt, last_success, last_error, consecutive_failures, data_time)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, location_id) DO UPDATE SET
      last_attempt = excluded.last_attempt,
      last_success = COALESCE(excluded.last_success, source_status.last_success),
      last_error = excluded.last_error,
      consecutive_failures = CASE WHEN excluded.last_success IS NULL THEN source_status.consecutive_failures + 1 ELSE 0 END,
      data_time = COALESCE(excluded.data_time, source_status.data_time)`)
    .run(source, locationId, t, ok ? t : null, ok ? null : String(error).slice(0, 500), ok ? 0 : 1, dataTime);
}
export function listSourceStatus() {
  return db.prepare('SELECT * FROM source_status ORDER BY source, location_id').all();
}
export function setOutageNotified(source, locationId, v) {
  db.prepare('UPDATE source_status SET outage_notified = ? WHERE source = ? AND location_id = ?').run(v ? 1 : 0, source, locationId);
}

// ---------- Snapshots (Rohdaten normalisiert) ----------
// Unveränderte Lieferungen (z. B. gleicher MOSMIX-Lauf) werden nicht erneut gespeichert, nur der Abrufzeitpunkt
// wird aktualisiert – die Aktualitätsprüfung bleibt damit korrekt.
export function saveSnapshot(locationId, kind, payload) {
  const text = JSON.stringify(payload);
  const last = db.prepare('SELECT id, payload FROM snapshots WHERE location_id = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(locationId, kind);
  if (last && last.payload === text) { db.prepare('UPDATE snapshots SET fetched_at = ? WHERE id = ?').run(nowIso(), last.id); return; }
  db.prepare('INSERT INTO snapshots (location_id, kind, fetched_at, payload) VALUES (?,?,?,?)').run(locationId, kind, nowIso(), text);
}
export function latestSnapshot(locationId, kind) {
  const r = db.prepare('SELECT * FROM snapshots WHERE location_id = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(locationId, kind);
  return r ? { fetchedAt: r.fetched_at, data: parse(r.payload) } : null;
}

// ---------- Bewertungen ----------
// Aktuelle Bewertung immer vollständig; Verlauf nur bei Änderung (Stufe, Vollständigkeit, Gefahren) oder alle 15 min.
export const HISTORY_EVERY_MIN = 15;
export function saveAssessment(locationId, a) {
  db.prepare(`INSERT INTO assessment_latest (location_id, created_at, payload) VALUES (?,?,?)
    ON CONFLICT(location_id) DO UPDATE SET created_at = excluded.created_at, payload = excluded.payload`)
    .run(locationId, a.createdAt, JSON.stringify(a));
  const last = db.prepare('SELECT created_at, payload FROM assessments WHERE location_id = ? ORDER BY id DESC LIMIT 1').get(locationId);
  const due = !last || Date.parse(a.createdAt) - Date.parse(last.created_at) >= HISTORY_EVERY_MIN * 60e3 || hazardSig(parse(last.payload, {})) !== hazardSig(a);
  if (due) db.prepare('INSERT INTO assessments (location_id, created_at, level, complete, payload) VALUES (?,?,?,?,?)')
    .run(locationId, a.createdAt, a.level, a.complete ? 1 : 0, JSON.stringify(slim(a)));
}
export function latestAssessment(locationId) {
  const r = db.prepare('SELECT payload FROM assessment_latest WHERE location_id = ?').get(locationId);
  return r ? parse(r.payload) : null;
}

// ---------- Prognose- und Messarchiv ----------
export function archiveForecast(locationId, source, run, payload, { replace = false } = {}) {
  db.prepare(`INSERT ${replace ? 'OR REPLACE' : 'OR IGNORE'} INTO forecast_archive (location_id, source, run, created_at, payload) VALUES (?,?,?,?,?)`)
    .run(locationId, source, run, nowIso(), JSON.stringify(payload));
}
export function archiveObservations(locationId, rows) {
  const up = db.prepare(`INSERT INTO obs_archive (location_id, time, updated_at, payload) VALUES (?,?,?,?)
    ON CONFLICT(location_id, time) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload WHERE obs_archive.payload <> excluded.payload`);
  for (const r of rows) up.run(locationId, r.time, nowIso(), JSON.stringify(r.payload));
}
export function archiveStats() {
  const f = db.prepare('SELECT source, COUNT(*) AS n, MIN(run) AS first, MAX(run) AS last FROM forecast_archive GROUP BY source').all();
  const o = db.prepare('SELECT COUNT(*) AS n, MIN(time) AS first, MAX(time) AS last FROM obs_archive').get();
  return { forecasts: f, observations: o };
}
export function forecastArchive(locationId, source, sinceIso, untilIso = '9999') {
  return db.prepare('SELECT run, payload FROM forecast_archive WHERE location_id = ? AND source = ? AND run >= ? AND run < ? ORDER BY run')
    .all(locationId, source, sinceIso, untilIso).map((r) => ({ run: r.run, ...parse(r.payload, {}) }));
}
export function obsArchive(locationId, sinceIso, untilIso = '9999') {
  return db.prepare('SELECT time, payload FROM obs_archive WHERE location_id = ? AND time >= ? AND time < ? ORDER BY time')
    .all(locationId, sinceIso, untilIso).map((r) => ({ time: r.time, ...parse(r.payload, {}) }));
}
export function dbSize() {
  const pages = db.prepare('PRAGMA page_count').get().page_count; const free = db.prepare('PRAGMA freelist_count').get().freelist_count;
  const size = db.prepare('PRAGMA page_size').get().page_size;
  return { bytes: pages * size, freeBytes: free * size };
}
export function assessmentHistory(locationId, hours = 72) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  return db.prepare('SELECT created_at, level, complete FROM assessments WHERE location_id = ? AND created_at >= ? ORDER BY id')
    .all(locationId, since);
}

// ---------- Änderungen ----------
export function saveChange(locationId, c) {
  db.prepare('INSERT INTO changes (location_id, created_at, kind, hazard, level, title, detail, payload) VALUES (?,?,?,?,?,?,?,?)')
    .run(locationId, nowIso(), c.kind, c.hazard || null, c.level, c.title, c.detail || null, JSON.stringify(c));
}
export function listChanges({ locationId = null, limit = 50 } = {}) {
  const rows = locationId
    ? db.prepare('SELECT * FROM changes WHERE location_id = ? ORDER BY id DESC LIMIT ?').all(locationId, limit)
    : db.prepare('SELECT * FROM changes ORDER BY id DESC LIMIT ?').all(limit);
  return rows.map((r) => ({ ...r, payload: parse(r.payload, {}) }));
}

// ---------- Warnungen ----------
export function upsertWarning(locationId, w) {
  const t = nowIso();
  const existing = db.prepare('SELECT id FROM warnings WHERE id = ? AND location_id = ?').get(w.id, locationId);
  db.prepare(`INSERT INTO warnings (id, location_id, event, event_code, severity, level, onset, expires, headline, description, instruction, source, first_seen, last_seen)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id, location_id) DO UPDATE SET event=excluded.event, severity=excluded.severity, level=excluded.level,
      onset=excluded.onset, expires=excluded.expires, headline=excluded.headline, description=excluded.description,
      instruction=excluded.instruction, last_seen=excluded.last_seen, ended_at=NULL`)
    .run(...[w.id, locationId, w.event, w.eventCode, w.severity, w.level, w.onset, w.expires, w.headline, w.description, w.instruction, w.source, t, t].map((v) => v ?? null));
  return !existing;
}
export function activeWarnings(locationId) {
  return db.prepare('SELECT * FROM warnings WHERE location_id = ? AND ended_at IS NULL ORDER BY onset').all(locationId);
}
export function endWarning(id, locationId) {
  db.prepare('UPDATE warnings SET ended_at = ? WHERE id = ? AND location_id = ?').run(nowIso(), id, locationId);
}
export function warningHistory(locationId, limit = 50) {
  return db.prepare('SELECT * FROM warnings WHERE location_id = ? ORDER BY first_seen DESC LIMIT ?').all(locationId, limit);
}

// ---------- Nachrichten ----------
export function newsExists(id) { return !!db.prepare('SELECT 1 FROM news WHERE id = ?').get(id); }
export function insertNews(n) {
  db.prepare(`INSERT OR IGNORE INTO news (id, url, title, source, feed, published_at, first_seen, regions, terms, temporal, cluster, summary, ai)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(n.id, n.url, n.title, n.source, n.feed, n.publishedAt, nowIso(), JSON.stringify(n.regions), JSON.stringify(n.terms),
      n.temporal, n.cluster, n.summary || null, n.ai ? 1 : 0);
}
export function recentNews(hours = 72, limit = 100) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  return db.prepare('SELECT * FROM news WHERE COALESCE(published_at, first_seen) >= ? ORDER BY COALESCE(published_at, first_seen) DESC LIMIT ?')
    .all(since, limit).map((r) => ({ ...r, regions: parse(r.regions, []), terms: parse(r.terms, []) }));
}
export function updateNewsAi(id, { temporal, summary, regions }) {
  db.prepare('UPDATE news SET temporal = ?, summary = ?, regions = ?, ai = 1 WHERE id = ?').run(temporal, summary, JSON.stringify(regions), id);
}

// ---------- Push-Geräte ----------
export function savePushSubscription({ endpoint, keys }, label) {
  db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, created_at) VALUES (?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, fail_count = 0, last_error = NULL`)
    .run(endpoint, keys.p256dh, keys.auth, label || null, nowIso());
}
export function listPushSubscriptions() {
  return db.prepare('SELECT * FROM push_subscriptions ORDER BY id').all().map((r) => ({ ...r, keys: { p256dh: r.p256dh, auth: r.auth } }));
}
export function pushDevices() {
  return db.prepare('SELECT id, label, created_at, last_ok, last_error, fail_count FROM push_subscriptions ORDER BY id').all();
}
export function hasPushSubscription(endpoint) { return !!db.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint = ?').get(endpoint); }
export function deletePushSubscription({ id, endpoint }) {
  if (id) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(id);
  else db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}
export function markPush(id, ok, error) {
  if (ok) db.prepare('UPDATE push_subscriptions SET last_ok = ?, last_error = NULL, fail_count = 0 WHERE id = ?').run(nowIso(), id);
  else db.prepare('UPDATE push_subscriptions SET last_error = ?, fail_count = fail_count + 1 WHERE id = ?').run(String(error || '').slice(0, 300), id);
}

// ---------- Benachrichtigungen ----------
export function lastNotification(dedupeKey) {
  return db.prepare("SELECT * FROM notifications WHERE dedupe_key = ? AND status IN ('sent','no_channel') ORDER BY id DESC LIMIT 1").get(dedupeKey);
}
export function logNotification(n) {
  const r = db.prepare('INSERT INTO notifications (created_at, location_id, dedupe_key, level, kind, text, status, channels, error) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(nowIso(), n.locationId ?? null, n.dedupeKey, n.level, n.kind, n.text, n.status, n.channels || null, n.error || null);
  return Number(r.lastInsertRowid);
}
export function updateNotificationStatus(id, status, channels, error) {
  db.prepare('UPDATE notifications SET status = ?, channels = ?, error = ? WHERE id = ?').run(status, channels || null, error || null, id);
}
export function deferredNotifications() {
  return db.prepare("SELECT * FROM notifications WHERE status = 'deferred' ORDER BY id").all();
}
export function listNotifications(limit = 50) {
  return db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(limit);
}

// ---------- Lageberichte ----------
export function reportExists(kind, forDate) {
  return !!db.prepare('SELECT 1 FROM reports WHERE kind = ? AND for_date = ?').get(kind, forDate);
}
export function saveReport(r) {
  const res = db.prepare('INSERT INTO reports (kind, for_date, created_at, level, text, payload, status) VALUES (?,?,?,?,?,?,?)')
    .run(r.kind, r.forDate, nowIso(), r.level, r.text, JSON.stringify(r.payload || {}), r.status || null);
  return Number(res.lastInsertRowid);
}
export function updateReportStatus(id, status) { db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(status, id); }
export function listReports(limit = 20) {
  return db.prepare('SELECT id, kind, for_date, created_at, level, text, payload, status FROM reports ORDER BY id DESC LIMIT ?').all(limit)
    .map((r) => ({ ...r, payload: parse(r.payload, {}) }));
}

// ---------- Rückmeldungen zur Prognosequalität ----------
export const FEEDBACK_OUTCOMES = ['occurred', 'not_occurred', 'earlier', 'later', 'missed'];
export function addFeedback(f) {
  const r = db.prepare(`INSERT INTO feedback (created_at, location_id, ref_type, ref_id, hazard, level, predicted_start, outcome, offset_hours, note, snapshot)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(nowIso(), f.locationId ?? null, f.refType, f.refId ?? null, f.hazard ?? null, f.level ?? null, f.predictedStart ?? null,
      f.outcome, f.offsetHours ?? null, f.note ?? null, JSON.stringify(f.snapshot || {}));
  return Number(r.lastInsertRowid);
}
export function listFeedback(limit = 500) {
  return db.prepare('SELECT * FROM feedback ORDER BY id DESC LIMIT ?').all(limit).map((r) => ({ ...r, snapshot: parse(r.snapshot, {}) }));
}
export function feedbackStats() {
  const rows = db.prepare('SELECT hazard, outcome, COUNT(*) AS n, AVG(offset_hours) AS avgOffset FROM feedback GROUP BY hazard, outcome').all();
  const byHazard = {};
  for (const r of rows) {
    const h = byHazard[r.hazard || 'unbekannt'] ||= { total: 0, occurred: 0, not_occurred: 0, earlier: 0, later: 0, missed: 0, avgOffset: {} };
    h[r.outcome] = r.n; h.total += r.n;
    if (r.avgOffset != null) h.avgOffset[r.outcome] = Math.round(r.avgOffset * 10) / 10;
  }
  for (const h of Object.values(byHazard)) {
    const warned = h.occurred + h.not_occurred + h.earlier + h.later;
    // Trefferquote der Warnungen und Anteil verpasster Ereignisse – nur beschreibend
    h.hitRate = warned ? Math.round(((h.occurred + h.earlier + h.later) / warned) * 100) : null;
    h.falseAlarmRate = warned ? Math.round((h.not_occurred / warned) * 100) : null;
  }
  return byHazard;
}
export function findChange(id) {
  const r = db.prepare('SELECT * FROM changes WHERE id = ?').get(id);
  return r ? { ...r, payload: parse(r.payload, {}) } : null;
}
export function findWarning(id) {
  return db.prepare('SELECT * FROM warnings WHERE id = ? ORDER BY last_seen DESC LIMIT 1').get(id) || null;
}

// ---------- Aufräumen ----------
export function prune() {
  const d = (days) => new Date(Date.now() - days * 86400e3).toISOString();
  // Rohdaten: kurzlebige Arten 1 Tag, Prognosen 3 Tage (dauerhaft relevante Werte stehen in den Archiven)
  db.prepare(`DELETE FROM snapshots WHERE fetched_at < ? AND kind IN ('radar', 'region_radar', 'observations', 'warnings_meta', 'map_warnings', 'swsmos_probe')`).run(d(1));
  db.prepare('DELETE FROM snapshots WHERE fetched_at < ?').run(d(3));
  db.prepare('DELETE FROM assessments WHERE created_at < ?').run(d(90));
  db.prepare('DELETE FROM news WHERE first_seen < ?').run(d(30));
  db.prepare('DELETE FROM notifications WHERE created_at < ?').run(d(180));
  db.prepare('DELETE FROM changes WHERE created_at < ?').run(d(365));
  db.prepare('DELETE FROM reports WHERE created_at < ?').run(d(180));
  // Rückmeldungen, Prognose- und Messarchiv werden NICHT gelöscht (Langzeitauswertung)
  // Freien Platz zurückgeben: nach der Umstellung bzw. wenn mehr als ein Viertel der Datei ungenutzt ist
  const { bytes, freeBytes } = dbSize();
  if (getMeta('vacuum_due') === '1' || (freeBytes > 8e6 && freeBytes > bytes / 4)) {
    db.exec('VACUUM');
    setMeta('vacuum_due', '0'); setMeta('last_vacuum', nowIso());
  }
}
