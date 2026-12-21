import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { config, LEVEL_LABEL, staleAfter, intervals } from './config.js';
import * as db from './db.js';
import { geocode } from './sources/openmeteo.js';
import { DEFAULT_FEEDS, AUTOBAHN_ROADS } from './sources/news.js';
import { MODEL_CATALOG, FAMILY_LABEL } from './sources/models.js';
import { channelsConfigured } from './notify/channels.js';
import { sendTest } from './notify/notifier.js';
import * as monitor from './monitor.js';
import { aiEnabled } from './sources/newsAi.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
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

function adminAuth(req) {
  const ip = req.socket.remoteAddress;
  const f = failed.get(ip);
  if (f && f.until > Date.now()) return { ok: false, status: 429, error: 'Zu viele Fehlversuche – bitte später erneut.' };
  if (!config.adminToken || config.adminToken.length < 16) return { ok: false, status: 403, error: 'Admin-Schnittstelle deaktiviert (ADMIN_TOKEN ≥ 16 Zeichen setzen).' };
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (token && safeEq(token, config.adminToken)) { failed.delete(ip); return { ok: true }; }
  const n = (f?.n || 0) + 1;
  failed.set(ip, { n, until: n >= 5 ? Date.now() + 15 * 60e3 : 0 });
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
      };
    }),
    demo: config.demoMode,
    channels: channelsConfigured(), ai: aiEnabled(), adminEnabled: !!(config.adminToken && config.adminToken.length >= 16),
    settings: db.getSettings(),
  };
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
    if (p === '/api/admin/test-notification' && m === 'POST') return send(res, 200, { status: await sendTest() });
    if ((r = p.match(/^\/api\/admin\/run\/(\w+)$/)) && m === 'POST') {
      const jobs = { warnings: monitor.jobWarnings, models: monitor.jobModels, observations: monitor.jobObservations, radar: monitor.jobRadar, mosmix: monitor.jobMosmix, news: monitor.jobNews, health: monitor.jobHealth };
      if (!jobs[r[1]]) return send(res, 404, { error: 'Job unbekannt' });
      await jobs[r[1]]();
      return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: 'Nicht gefunden' });
}

const LEVELS = ['green', 'yellow', 'orange', 'red'];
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
  numIn('snowOrangeCm24h', 0.1, 30); numIn('snowRedCm12h', 0.5, 50); numIn('frostThresholdC', -2, 3); numIn('nowcastMinutes', 15, 120); numIn('dailySummaryHour', -1, 23);
  if (Array.isArray(b.extraFeeds)) {
    out.extraFeeds = b.extraFeeds.filter((f) => f && /^https:\/\//.test(f.url)).slice(0, 20)
      .map((f, i) => ({ id: `extra${i}`, name: String(f.name || f.url).slice(0, 60), url: String(f.url).slice(0, 500), regional: !!f.regional, kind: 'rss' }));
  }
  return out;
}

async function serveStatic(req, res, url) {
  let path = decodeURIComponent(url.pathname);
  if (path === '/') path = '/index.html';
  const file = normalize(join(PUBLIC, path));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Verboten');
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error();
    const body = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': path === '/sw.js' || ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
    res.end(body);
  } catch { send(res, 404, 'Nicht gefunden'); }
}

export function createApp() {
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/healthz') {
        const s = sources().status.filter((x) => ['warnings', 'models'].includes(x.source));
        const ok = s.length > 0 && s.every((x) => !x.stale);
        return send(res, ok ? 200 : 503, { ok, stale: s.filter((x) => x.stale).map((x) => `${x.source}@${x.location}`) });
      }
      if (!dashboardAuth(req)) return send(res, 401, 'Anmeldung erforderlich', { 'WWW-Authenticate': 'Basic realm="Winterdienst", charset="UTF-8"' });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET') return send(res, 405, 'Methode nicht erlaubt');
      return await serveStatic(req, res, url);
    } catch (e) {
      console.error(e);
      send(res, e.status || 500, { error: e.status ? e.message : 'Interner Fehler' });
    }
  });
}
