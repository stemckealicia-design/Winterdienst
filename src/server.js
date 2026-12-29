import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { config, LEVEL_LABEL, staleAfter, intervals } from './config.js';
import * as db from './db.js';
import { createReadStream, existsSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { geocode } from './sources/geocode.js';
import { DEFAULT_FEEDS, AUTOBAHN_ROADS } from './sources/news.js';
import { MODEL_CATALOG, FAMILY_LABEL } from './sources/models.js';
import { channelsConfigured, pushEnabled } from './notify/channels.js';
import { validSubscription } from './notify/webpush.js';
import { sendTest } from './notify/notifier.js';
import { createAndSendReport } from './report.js';
import * as monitor from './monitor.js';
import { aiEnabled } from './sources/newsAi.js';
import { appVersion, updateInfo, requestUpdate, requestCheck, omTestInfo, requestOmTest } from './update.js';
import { evaluate } from './evaluation.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.pbf': 'application/x-protobuf' };
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; style-src-attr 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
};

const safeEq = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const failed = new Map(); // IP → { n, until } – Bremse gegen Token-Raten

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 100_000) throw Object.assign(new Error('Body zu groß'), { status: 413 }); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(new Error('Ungültiges JSON'), { status: 400 }); }
}

function dashboardAuth(req) {
  if (!config.dashboardPassword) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const [u, ...p] = Buffer.from(h.slice(6), 'base64').toString().split(':');
  return safeEq(u, config.dashboardUser) && safeEq(p.join(':'), config.dashboardPassword);
}

// Absender-IP: hinter dem eigenen Reverse-Proxy (Caddy, privates Netz) zählt dessen X-Forwarded-For,
// sonst die Verbindungsadresse. Caddy überschreibt X-Forwarded-For von außen, es ist daher nicht fälschbar.
const PRIVATE = /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|::ffff:(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\.|f[cd])/i;
export function clientIp(req) {
  const peer = req.socket.remoteAddress || '';
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  return PRIVATE.test(peer) && xff.length ? xff.at(-1) : peer;
}
// Bremse gegen Token-Raten: je Adresse 5 Fehlversuche → 15 min Sperre; zusätzlich höchstens 30 Fehlversuche
// je Stunde insgesamt (gegen viele wechselnde Adressen). Erfolgreiche Anmeldungen sind davon nicht betroffen,
// solange die eigene Adresse nicht gesperrt ist.
const globalFails = [];
export function adminAuth(req, now = Date.now()) {
  const ip = clientIp(req);
  const f = failed.get(ip);
  if (f && f.until > now) return { ok: false, status: 429, error: 'Zu viele Fehlversuche – bitte später erneut.' };
  if (!config.adminToken || config.adminToken.length < 16) return { ok: false, status: 403, error: 'Admin-Schnittstelle deaktiviert (ADMIN_TOKEN ≥ 16 Zeichen setzen).' };
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  while (globalFails.length && globalFails[0] < now - 3600e3) globalFails.shift();
  if (token && globalFails.length < 30 && safeEq(token, config.adminToken)) { failed.delete(ip); return { ok: true }; }
  if (globalFails.length >= 30) return { ok: false, status: 429, error: 'Zu viele Fehlversuche – bitte später erneut.' };
  globalFails.push(now);
  const n = (f && f.seen > now - 3600e3 ? f.n : 0) + 1;
  failed.set(ip, { n, seen: now, until: n >= 5 ? now + 15 * 60e3 : 0 });
  if (failed.size > 5000) for (const [k, v] of failed) if (v.seen < now - 3600e3) failed.delete(k);
  return { ok: false, status: 401, error: 'Admin-Token ungültig.' };
}

// ---------------------------------------------------------------- API-Antworten
function overview() {
  const locs = db.listLocations();
  return {
    generatedAt: new Date().toISOString(),
    levels: LEVEL_LABEL,
    locations: locs.map((l) => {
      const a = l.active ? db.latestAssessment(l.id) : null;
      return {
        id: l.id, name: l.name, lat: l.lat, lon: l.lon, postcode: l.postcode, active: l.active,
        level: a?.level || null, summary: a?.summary || null, complete: a?.complete ?? false, dataIssues: a?.dataIssues || [],
        next: a?.next || null, dangerStart: a?.dangerStart || null, updatedAt: a?.createdAt || null,
        temp: a?.current?.temp ?? a?.hourly?.[0]?.temp ?? null, condition: a?.current?.condition || null,
        hazards: (a?.hazards || []).filter((h) => h.level !== 'green').slice(0, 4).map((h) => ({ hazard: h.hazard, label: h.label, level: h.level, start: h.start, confidence: h.confidence })),
        official: (a?.official || []).map((w) => ({ event: w.event, level: w.level, onset: w.onset, expires: w.expires })),
        basis: a?.basis || null,
      };
    }),
    plan: planInfo(),
    demo: config.demoMode,
    channels: channelsConfigured(), ai: aiEnabled(), adminEnabled: !!(config.adminToken && config.adminToken.length >= 16),
    settings: db.getSettings(),
  };
}

// Betriebsart + Einschränkungen transparent machen
function planInfo() {
  const plan = monitor.sourcePlan();
  const limits = [];
  if (!plan.openMeteo) {
    limits.push('Kein Multi-Modell-Vergleich (ICON-D2, GFS, AROME, UKMO nicht aktiv) – die Prognosesicherheit wird deshalb höchstens als „niedrig“ ausgewiesen.');
    limits.push('Keine Frostgrenze (Nullgradgrenze) und keine modellierte Straßenoberflächentemperatur; Boden = MOSMIX-5-cm-Temperatur (Näherung).');
    limits.push('MOSMIX gilt für die nächstgelegene DWD-Station, nicht exakt für den Ort.');
    if (plan.metNorway) limits.push('MET Norway nutzt in Deutschland ECMWF IFS – zählt mit MOSMIX nicht als unabhängige Bestätigung.');
  } else if (plan.mode === 'selfhosted') {
    limits.push('Fällt die eigene Open-Meteo-Instanz aus, rechnet die App automatisch nur mit MOSMIX und MET Norway weiter – die Datenbasis wird dann als eingeschränkt angezeigt.');
  } else if (plan.mode === 'noncommercial') {
    limits.push('Open-Meteo läuft OHNE Schlüssel – laut Lizenz nur für nicht-kommerzielle Tests zulässig.');
  }
  const active = [
    { id: 'warnings', name: 'DWD-Warnungen (GeoServer WFS, Ersatz Bright Sky)', licence: 'DWD Open Data, frei gewerblich nutzbar' },
    { id: 'observations', name: 'DWD-Stationsmessungen (Bright Sky)', licence: 'DWD Open Data, frei gewerblich nutzbar' },
    { id: 'radar', name: 'DWD-Radar RV mit Nowcast (Bright Sky)', licence: 'DWD Open Data, frei gewerblich nutzbar' },
    { id: 'mosmix', name: 'DWD MOSMIX_L (direkt, Ersatz Bright Sky)', licence: 'DWD Open Data, frei gewerblich nutzbar' },
    ...(plan.metNorway ? [{ id: 'metno', name: 'MET Norway Locationforecast', licence: 'CC BY 4.0, frei gewerblich nutzbar' }] : []),
    ...(plan.openMeteo ? [{ id: 'models', name: `Open-Meteo Multi-Modell (${{ selfhosted: 'eigene Instanz: ICON, ECMWF, GFS, Météo-France, UK Met Office', commercial: 'mit Schlüssel' }[plan.mode] || 'ohne Schlüssel – nur nicht-kommerziell'})`, licence: { selfhosted: 'Daten CC BY 4.0, frei gewerblich nutzbar, keine laufenden Kosten', commercial: 'kostenpflichtiges Abo' }[plan.mode] || 'nur nicht-kommerziell' }] : []),
  ];
  return { mode: plan.mode, primary: plan.primary, expectedFamilies: plan.expected, active, limits };
}

// Laufzeit-Verifikation einer Quelle: live verifiziert / noch nicht verifiziert / nicht verfügbar
function verification(rows) {
  if (!rows.length || rows.every((r) => !r.last_attempt)) return 'noch nicht verifiziert';
  if (rows.some((r) => r.last_success)) return 'live verifiziert';
  return 'nicht verfügbar';
}

function mapData() {
  const now = Date.now();
  const rad = db.latestSnapshot(0, 'region_radar');
  const mw = db.latestSnapshot(0, 'map_warnings');
  const ov = overview().locations.filter((l) => l.active);
  return {
    locations: ov.map(({ id, name, lat, lon, level, dangerStart, complete, hazards }) => ({ id, name, lat, lon, level, dangerStart, complete, hazards })),
    radar: rad ? { ...rad.data, fetchedAt: rad.fetchedAt, stale: now - Date.parse(rad.fetchedAt) > staleAfter.regionRadar * 60e3 } : null,
    warnings: mw ? { list: mw.data.warnings, fetchedAt: mw.fetchedAt, stale: now - Date.parse(mw.fetchedAt) > 30 * 60e3 } : null,
  };
}

function lastCheck() {
  const f = new URL('../data/source-check.json', import.meta.url);
  try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch { return null; }
}

function feedbackCsv() {
  const head = ['id', 'created_at', 'location', 'ref_type', 'ref_id', 'hazard', 'level', 'predicted_start', 'outcome', 'offset_hours', 'note'];
  const locs = Object.fromEntries(db.listLocations().map((l) => [l.id, l.name]));
  const q = (v) => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [head.join(';'), ...db.listFeedback(100000).map((f) => [f.id, f.created_at, locs[f.location_id] || '', f.ref_type, f.ref_id, f.hazard, f.level, f.predicted_start, f.outcome, f.offset_hours, f.note].map(q).join(';'))].join('\n');
}

function locationDetail(id) {
  const loc = db.getLocation(id);
  if (!loc) return null;
  return {
    location: loc, assessment: db.latestAssessment(id),
    warnings: db.activeWarnings(id), warningHistory: db.warningHistory(id, 30),
    changes: db.listChanges({ locationId: id, limit: 60 }),
    levelHistory: db.assessmentHistory(id, 168),
  };
}

// Stationen je Einsatzgebiet: Messung (Herkunft je Messgröße), MOSMIX-Prognosepunkt, SWSMOS-Straßenwetter
function stationInfo() {
  const cov = db.latestSnapshot(0, 'swsmos_coverage');
  return {
    swsmos: cov ? { checkedAt: cov.data.checkedAt, radiusKm: cov.data.radiusKm, catalogueStations: cov.data.catalogue?.stations ?? null, file: cov.data.probe?.file || null, fileDate: cov.data.probe?.fileDate || null, probeError: cov.data.probe?.error || null } : null,
    locations: db.listLocations({ activeOnly: true }).map((l) => {
      const obs = db.latestSnapshot(l.id, 'observations')?.data;
      const mos = db.latestSnapshot(l.id, 'mosmix')?.data?.series;
      const sw = cov?.data.locations?.find((x) => x.id === l.id);
      const origin = {};
      for (const [k, o] of Object.entries(obs?.origin || {})) if (o?.name) (origin[o.name] ||= { name: o.name, distanceM: o.distanceM, heightM: o.heightM, values: [] }).values.push(k);
      return {
        id: l.id, name: l.name, elevation: l.meta.elevation ?? null,
        observation: obs ? { station: obs.station, distanceM: obs.distanceM, chosen: !!obs.chosenStation, origin: Object.values(origin) } : null,
        choice: l.meta.obsStation || null,
        mosmix: mos ? { station: mos.station || null, stationId: mos.stationId || l.meta.mosmixId || null } : null,
        swsmos: sw ? sw.stations.map(({ id, name, distanceM, height, forecastRows }) => ({ id, name, distanceM, height, forecastRows })) : null,
      };
    }),
  };
}

function sources() {
  const rows = db.listSourceStatus();
  const locs = Object.fromEntries(db.listLocations().map((l) => [l.id, l.name]));
  const now = Date.now();
  return {
    status: rows.map((r) => {
      const base = r.source.split(':')[0];
      const limit = (staleAfter[base] || staleAfter.news) * 60e3;
      return { ...r, location: locs[r.location_id] || null, stale: !r.last_success || now - Date.parse(r.last_success) > limit, staleAfterMin: limit / 60e3 };
    }),
    verification: Object.fromEntries([...new Set(rows.map((r) => r.source))].map((src) => [src, verification(rows.filter((r) => r.source === src))])),
    plan: planInfo(), lastCheck: lastCheck(),
    stations: stationInfo(), archive: { ...db.archiveStats(), db: db.dbSize() },
    newsFilter: (() => { try { return JSON.parse(db.getMeta('news_filter') || 'null'); } catch { return null; } })(),
    omTest: omTestInfo(),
    intervals, models: MODEL_CATALOG, families: FAMILY_LABEL,
    feeds: DEFAULT_FEEDS.map(({ id, name, kind, verified }) => ({ id, name, kind, verified: verified !== false })), roads: AUTOBAHN_ROADS,
  };
}

// ---------------------------------------------------------------- Router
async function api(req, res, url) {
  const p = url.pathname; const m = req.method;
  if (p === '/api/overview' && m === 'GET') return send(res, 200, overview());
  let r;
  if ((r = p.match(/^\/api\/location\/(\d+)$/)) && m === 'GET') { const d = locationDetail(Number(r[1])); return d ? send(res, 200, d) : send(res, 404, { error: 'Ort unbekannt' }); }
  if (p === '/api/news' && m === 'GET') return send(res, 200, { news: db.recentNews(Number(url.searchParams.get('hours')) || 72, 150) });
  if (p === '/api/history' && m === 'GET') return send(res, 200, { changes: db.listChanges({ limit: 150 }), notifications: db.listNotifications(100) });
  if (p === '/api/sources' && m === 'GET') return send(res, 200, sources());
  if (p === '/api/version' && m === 'GET') return send(res, 200, updateInfo());
  if (p === '/api/evaluation' && m === 'GET') {
    const id = Number(url.searchParams.get('location'));
    if (!db.getLocation(id)) return send(res, 404, { error: 'Einsatzgebiet nicht gefunden' });
    return send(res, 200, evaluate(id, { days: Number(url.searchParams.get('days')) || 30 }));
  }
  if (p === '/api/map' && m === 'GET') return send(res, 200, mapData());
  if (p === '/api/reports' && m === 'GET') return send(res, 200, { reports: db.listReports(20) });
  if (p === '/api/feedback' && m === 'GET') return send(res, 200, { feedback: db.listFeedback(200), stats: db.feedbackStats(), outcomes: db.FEEDBACK_OUTCOMES });

  if (p === '/api/push/key' && m === 'GET') return send(res, 200, { publicKey: pushEnabled() ? config.vapidPublicKey : null });
  if (p.startsWith('/api/admin/')) {
    const auth = adminAuth(req);
    if (!auth.ok) return send(res, auth.status, { error: auth.error });
    if (p === '/api/admin/geocode' && m === 'GET') return send(res, 200, { results: await geocode(String(url.searchParams.get('q') || '').slice(0, 80)) });
    if (p === '/api/admin/locations' && m === 'POST') {
      const b = await readBody(req);
      const lat = Number(b.lat); const lon = Number(b.lon);
      if (!b.name || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < 47 || lat > 55.5 || lon < 5.5 || lon > 15.5) return send(res, 400, { error: 'Name und Koordinaten in Deutschland erforderlich.' });
      const loc = db.addLocation({ name: String(b.name).slice(0, 60), lat, lon, postcode: b.postcode ? String(b.postcode).slice(0, 10) : null, active: b.active !== false });
      monitor.refreshLocation(loc).catch(() => {});
      return send(res, 201, loc);
    }
    if ((r = p.match(/^\/api\/admin\/locations\/(\d+)$/))) {
      const id = Number(r[1]);
      if (m === 'PATCH') {
        const b = await readBody(req);
        const patch = {};
        if (typeof b.active === 'boolean') patch.active = b.active;
        if (b.name) patch.name = String(b.name).slice(0, 60);
        const loc = db.updateLocation(id, patch);
        if (loc?.active && patch.active) monitor.refreshLocation(loc).catch(() => {});
        return loc ? send(res, 200, loc) : send(res, 404, { error: 'Ort unbekannt' });
      }
      if (m === 'DELETE') { db.deleteLocation(id); return send(res, 204, ''); }
    }
    if (p === '/api/admin/settings' && m === 'PUT') return send(res, 200, db.saveSettings(validateSettings(await readBody(req))));
    if (p === '/api/admin/feedback' && m === 'POST') return send(res, 201, { id: addFeedbackFromBody(await readBody(req)) });
    if (p === '/api/admin/feedback.csv' && m === 'GET') return send(res, 200, feedbackCsv(), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="rueckmeldungen.csv"' });
    if ((r = p.match(/^\/api\/admin\/report\/(evening|morning|manual)$/)) && m === 'POST') {
      const b = await readBody(req);
      const out = await createAndSendReport(r[1], { send: b.send === true });
      return send(res, 200, { id: out.id, text: out.html, level: out.report.level });
    }
    if (p === '/api/admin/test-notification' && m === 'POST') return send(res, 200, { status: await sendTest(), channels: channelsConfigured() });
    // Push-Geräte: Anmeldung nur mit Admin-Token; Endpunkte/Schlüssel werden nie ausgegeben
    if (p === '/api/admin/push/subscribe' && m === 'POST') {
      if (!pushEnabled()) return send(res, 409, { error: 'Push ist auf dem Server nicht eingerichtet (VAPID-Schlüssel fehlen).' });
      const b = await readBody(req);
      if (!validSubscription(b.subscription)) return send(res, 400, { error: 'Ungültige Push-Anmeldung.' });
      db.savePushSubscription(b.subscription, b.label ? String(b.label).slice(0, 60) : null);
      return send(res, 201, { ok: true, devices: db.pushDevices().length });
    }
    if (p === '/api/admin/push/unsubscribe' && m === 'POST') { const b = await readBody(req); if (b.endpoint) db.deletePushSubscription({ endpoint: String(b.endpoint) }); return send(res, 200, { ok: true }); }
    if (p === '/api/admin/push/status' && m === 'POST') { const b = await readBody(req); return send(res, 200, { registered: !!(b.endpoint && db.hasPushSubscription(String(b.endpoint))) }); }
    if (p === '/api/admin/update' && m === 'POST') return send(res, 202, requestUpdate((await readBody(req)).sha));
    if (p === '/api/admin/update/check' && m === 'POST') return send(res, 202, requestCheck());
    if (p === '/api/admin/openmeteo-test' && m === 'POST') return send(res, 202, requestOmTest());
    if (p === '/api/admin/backup' && m === 'GET') {
      // Sicherung zum Herunterladen (Kopie außerhalb des Servers). Enthält keine Geheimnisse aus .env.
      const tmp = join(tmpdir(), `wd-backup-${process.pid}-${Date.now()}.db`);
      try { db.backupTo(tmp); const body = readFileSync(tmp); return send(res, 200, body, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="winterdienst-${new Date().toISOString().slice(0, 10)}.db"` }); }
      finally { try { unlinkSync(tmp); } catch { /* bereits entfernt */ } }
    }
    if (p === '/api/admin/push/devices' && m === 'GET') return send(res, 200, { devices: db.pushDevices() });
    if ((r = p.match(/^\/api\/admin\/push\/devices\/(\d+)$/)) && m === 'DELETE') { db.deletePushSubscription({ id: Number(r[1]) }); return send(res, 204, ''); }
    if ((r = p.match(/^\/api\/admin\/run\/(\w+)$/)) && m === 'POST') {
      const jobs = { warnings: monitor.jobWarnings, models: monitor.jobModels, observations: monitor.jobObservations, radar: monitor.jobRadar, mosmix: monitor.jobMosmix, metno: monitor.jobMetNorway, regionRadar: monitor.jobRegionRadar, swsmos: monitor.jobSwsmos, mapWarnings: monitor.jobMapWarnings, news: monitor.jobNews, health: monitor.jobHealth };
      if (!jobs[r[1]]) return send(res, 404, { error: 'Job unbekannt' });
      await jobs[r[1]]();
      return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: 'Nicht gefunden' });
}

const LEVELS = ['green', 'yellow', 'orange', 'red'];

// Rückmeldung zur Prognosequalität. Wird nur gespeichert – Schwellen werden NICHT automatisch angepasst.
export function addFeedbackFromBody(b) {
  if (!db.FEEDBACK_OUTCOMES.includes(b.outcome)) throw Object.assign(new Error('Ergebnis ungültig'), { status: 400 });
  const f = { outcome: b.outcome, note: b.note ? String(b.note).slice(0, 1000) : null };
  const off = Number(b.offsetHours);
  if (['earlier', 'later'].includes(b.outcome) && Number.isFinite(off) && Math.abs(off) <= 72) f.offsetHours = b.outcome === 'earlier' ? -Math.abs(off) : Math.abs(off);
  if (b.refType === 'change') {
    const c = db.findChange(Number(b.refId)); if (!c) throw Object.assign(new Error('Meldung unbekannt'), { status: 404 });
    Object.assign(f, { refType: 'change', refId: String(c.id), locationId: c.location_id, hazard: c.hazard, level: c.level, predictedStart: c.payload?.start || null, snapshot: { title: c.title, detail: c.detail, created_at: c.created_at } });
  } else if (b.refType === 'warning') {
    const w = db.findWarning(String(b.refId)); if (!w) throw Object.assign(new Error('Warnung unbekannt'), { status: 404 });
    Object.assign(f, { refType: 'warning', refId: w.id, locationId: w.location_id, hazard: w.event, level: w.level, predictedStart: w.onset, snapshot: { headline: w.headline } });
  } else {
    // nicht erkannte Gefahr (oder freie Rückmeldung)
    const loc = db.getLocation(Number(b.locationId)); if (!loc) throw Object.assign(new Error('Ort erforderlich'), { status: 400 });
    const t = b.time && !Number.isNaN(Date.parse(b.time)) ? new Date(b.time).toISOString() : null;
    Object.assign(f, { refType: 'free', locationId: loc.id, hazard: typeof b.hazard === 'string' ? b.hazard.slice(0, 40) : null, predictedStart: t });
  }
  return db.addFeedback(f);
}

export function validateSettings(b) {
  const out = {};
  const numIn = (k, lo, hi) => { if (b[k] !== undefined) { const v = Number(b[k]); if (Number.isFinite(v) && v >= lo && v <= hi) out[k] = v; } };
  if (LEVELS.includes(b.notifyMinLevel)) out.notifyMinLevel = b.notifyMinLevel;
  if (LEVELS.includes(b.nightMinLevel)) out.nightMinLevel = b.nightMinLevel;
  if (Array.isArray(b.notifyYellowHazards)) out.notifyYellowHazards = b.notifyYellowHazards.filter((x) => typeof x === 'string').slice(0, 12);
  if (b.quietHours && typeof b.quietHours === 'object') {
    const s = Number(b.quietHours.start); const e = Number(b.quietHours.end);
    if (s >= 0 && s < 24 && e >= 0 && e < 24) out.quietHours = { enabled: !!b.quietHours.enabled, start: s, end: e };
  }
  numIn('cooldownHours', 1, 48); numIn('earlierStartHours', 1, 24); numIn('snowIncreaseCm', 0.2, 20); numIn('tempDropK', 0.5, 10);
  numIn('snowOrangeCm24h', 0.1, 30); numIn('snowRedCm12h', 0.5, 50); numIn('frostThresholdC', -2, 3); numIn('nowcastMinutes', 15, 120);
  for (const k of ['eveningReport', 'morningReport']) {
    const r = b[k];
    if (r && typeof r === 'object' && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(r.time))) out[k] = { enabled: !!r.enabled, time: String(r.time) };
  }
  if (Array.isArray(b.extraFeeds)) {
    out.extraFeeds = b.extraFeeds.filter((f) => f && /^https:\/\//.test(f.url)).slice(0, 20)
      .map((f, i) => ({ id: `extra${i}`, name: String(f.name || f.url).slice(0, 60), url: String(f.url).slice(0, 500), regional: !!f.regional, kind: 'rss' }));
  }
  return out;
}

// Kartenhintergrund (data/map/region.pmtiles, per npm run map:fetch erzeugt) mit Byte-Range-Unterstützung
// Kartendaten neben der Datenbank (im Docker-Volume /data dauerhaft gespeichert)
const MAP_FILE = config.dbPath === ':memory:' ? join(process.cwd(), 'data', 'map', 'region.pmtiles') : join(dirname(config.dbPath), 'map', 'region.pmtiles');
async function serveMap(req, res) {
  let st;
  try { st = await stat(MAP_FILE); } catch { return send(res, 404, 'Kartenhintergrund nicht installiert (npm run map:fetch)'); }
  const base = { ...SECURITY_HEADERS, 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', 'Last-Modified': st.mtime.toUTCString() };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { ...base, 'Content-Length': st.size }); return req.method === 'HEAD' ? res.end() : createReadStream(MAP_FILE).pipe(res); }
  let start = m[1] === '' ? st.size - Number(m[2]) : Number(m[1]);
  let end = m[1] === '' || m[2] === '' ? st.size - 1 : Math.min(Number(m[2]), st.size - 1);
  if (!Number.isFinite(start) || start < 0) start = 0;
  if (start > end || start >= st.size) { res.writeHead(416, { ...base, 'Content-Range': `bytes */${st.size}` }); return res.end(); }
  res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  createReadStream(MAP_FILE, { start, end }).pipe(res);
}

async function serveStatic(req, res, url) {
  let path = decodeURIComponent(url.pathname);
  if (path === '/') path = '/index.html';
  const file = normalize(join(PUBLIC, path));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Verboten');
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error();
    const ext = extname(file);
    // Programmteile (HTML, JS, CSS, Manifest) bei jedem Laden kurz gegenprüfen: nach einem Update sofort
    // die neue Oberfläche, ohne erneuten Download, solange sich nichts geändert hat (304)
    const code = ['.html', '.js', '.css', '.webmanifest'].includes(ext);
    const etag = `"${(process.env.APP_COMMIT || 'dev').slice(0, 12)}-${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const head = { ...SECURITY_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': code ? 'no-cache' : 'public, max-age=3600', ETag: etag };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
    const body = await readFile(file);
    res.writeHead(200, head);
    res.end(body);
  } catch { send(res, 404, 'Nicht gefunden'); }
}

export function createApp() {
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      // Lebenszeichen für die Funktionsprüfung nach Updates: Version + Datenbank lesbar (keine Wetterdaten-Prüfung)
      if (url.pathname === '/livez') {
        let ok = false; try { ok = db.getDb().prepare('SELECT COUNT(*) AS n FROM locations').get().n >= 0; } catch { ok = false; }
        return send(res, ok ? 200 : 503, { ok, commit: appVersion().commit });
      }
      if (url.pathname === '/healthz') {
        const s = sources().status.filter((x) => ['warnings', monitor.sourcePlan().primary].includes(x.source));
        const ok = s.length > 0 && s.every((x) => !x.stale);
        return send(res, ok ? 200 : 503, { ok, stale: s.filter((x) => x.stale).map((x) => `${x.source}@${x.location}`) });
      }
      if (!dashboardAuth(req)) return send(res, 401, 'Anmeldung erforderlich', { 'WWW-Authenticate': 'Basic realm="Winterdienst", charset="UTF-8"' });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (url.pathname === '/map/region.pmtiles' && ['GET', 'HEAD'].includes(req.method)) return await serveMap(req, res);
      if (req.method !== 'GET') return send(res, 405, 'Methode nicht erlaubt');
      return await serveStatic(req, res, url);
    } catch (e) {
      console.error(e);
      send(res, e.status || 500, { error: e.status ? e.message : 'Interner Fehler' });
    }
  });
}
