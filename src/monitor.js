// Hintergrundüberwachung: unabhängig vom Browser, läuft im Serverprozess.
import { config, intervals, staleAfter } from './config.js';
import * as db from './db.js';
import { fetchModels } from './sources/openmeteo.js';
import { fetchCurrent, fetchHourly, fetchRadar, fetchAlerts, mosmixAsSeries } from './sources/brightsky.js';
import { fetchWfsWarnings, classifyWarning } from './sources/warnings.js';
import { DEFAULT_FEEDS, AUTOBAHN_ROADS, fetchFeed, fetchAutobahn, processItems } from './sources/news.js';
import { analyzeNews, aiEnabled } from './sources/newsAi.js';
import { assess } from './engine/risk.js';
import { detectChanges } from './engine/changes.js';
import { processChanges, flushDeferred, notifySystem, sendDailySummary, berlinHour } from './notify/notifier.js';
import { fetchWithRetry } from './http.js';

const SOURCE_LABEL = {
  warnings: 'Amtliche DWD-Warnungen', observations: 'DWD-Stationsmessung', radar: 'DWD-Radar/Nowcast',
  models: 'Wettermodelle (Open-Meteo)', mosmix: 'DWD MOSMIX', news: 'Regionale Nachrichten',
};
// Ausfälle dieser Quellen werden aktiv gemeldet
const CRITICAL = ['warnings', 'models', 'observations'];

const log = (...a) => console.log(new Date().toISOString(), ...a);
const running = new Set();

async function guarded(name, fn) {
  if (running.has(name)) return; // keine überlappenden Läufe
  running.add(name);
  try { await fn(); } catch (e) { log(`[${name}] Fehler:`, e.message); } finally { running.delete(name); }
}

async function perLocation(source, fn) {
  for (const loc of db.listLocations({ activeOnly: true })) {
    let marked = false;
    // done(): Erfolg VOR der Neubewertung vermerken, damit die Bewertung die Quelle als aktuell sieht
    const done = (dataTime) => { if (!marked) { db.markSource(source, loc.id, true, { dataTime: dataTime || null }); marked = true; } };
    try {
      const dataTime = await fn(loc, done);
      done(dataTime);
    } catch (e) {
      if (marked) { log(`[${source}] ${loc.name}: Fehler nach Abruf: ${e.message}`); continue; }
      db.markSource(source, loc.id, false, { error: e.message });
      log(`[${source}] ${loc.name}: ${e.message}`);
    }
  }
}

// ---------------------------------------------------------------- Jobs
export async function jobWarnings() {
  await perLocation('warnings', async (loc, done) => {
    let list; let src = 'wfs';
    try { list = await fetchWfsWarnings(loc); } catch (e) {
      log(`[warnings] WFS fehlgeschlagen (${e.message}), nutze Bright Sky`);
      const r = await fetchAlerts(loc); list = r.alerts.filter((a) => a.status !== 'test'); src = 'brightsky';
      if (r.warnCellId && loc.meta.warnCellId !== r.warnCellId) db.updateLocation(loc.id, { meta: { warnCellId: r.warnCellId, warnCellName: r.warnCellName } });
    }
    const seen = new Set();
    for (const w of list) {
      const c = classifyWarning(w);
      db.upsertWarning(loc.id, { ...w, level: c.level, eventCode: w.eventCode });
      seen.add(w.id);
    }
    // Nur nach ERFOLGREICHEM Abruf werden verschwundene Warnungen beendet (kein falsches Entwarnen bei Ausfall)
    for (const w of db.activeWarnings(loc.id)) {
      if (!seen.has(w.id) || (w.expires && Date.parse(w.expires) < Date.now())) db.endWarning(w.id, loc.id);
    }
    db.saveSnapshot(loc.id, 'warnings_meta', { source: src, count: list.length });
    done();
    await reassess(loc, 'warnings');
  });
}

export async function jobObservations() {
  await perLocation('observations', async (loc, done) => {
    const cur = await fetchCurrent(loc);
    db.saveSnapshot(loc.id, 'observations', cur);
    done(cur.timestamp);
    await reassess(loc, 'observations');
    return cur.timestamp;
  });
}

export async function jobRadar() {
  await perLocation('radar', async (loc, done) => {
    const r = await fetchRadar(loc);
    db.saveSnapshot(loc.id, 'radar', r);
    done(r.frames[0]?.time);
    await reassess(loc, 'radar');
    return r.frames[0]?.time;
  });
}

export async function jobModels() {
  await perLocation('models', async (loc, done) => {
    const { series, elevation } = await fetchModels(loc);
    db.saveSnapshot(loc.id, 'models', { series, elevation });
    done();
    await reassess(loc, 'models');
    return new Date().toISOString();
  });
}

export async function jobMosmix() {
  await perLocation('mosmix', async (loc) => {
    const r = await fetchHourly(loc);
    db.saveSnapshot(loc.id, 'mosmix', { series: r.mosmix.length ? { ...mosmixAsSeries(r.mosmix), station: r.mosmixStation } : null, observations: r.observations });
    return r.mosmix[0]?.time;
  });
}

export async function jobNews() {
  const settings = db.getSettings();
  const locs = db.listLocations();
  const extraRegions = locs.map((l) => l.name.replace(/\s*\(.*\)/, ''));
  const known = db.recentNews(120, 500).map((n) => ({ id: n.id, title: n.title, source: n.source, cluster: n.cluster }));
  const raw = [];
  const feeds = [...DEFAULT_FEEDS, ...(settings.extraFeeds || [])];
  let ok = 0;
  for (const f of feeds) {
    try { raw.push(...await fetchFeed(f)); db.markSource(`news:${f.id}`, 0, true); ok++; } catch (e) { db.markSource(`news:${f.id}`, 0, false, { error: e.message }); }
  }
  for (const road of AUTOBAHN_ROADS) {
    try { raw.push(...await fetchAutobahn(road)); db.markSource(`autobahn:${road}`, 0, true); ok++; } catch (e) { db.markSource(`autobahn:${road}`, 0, false, { error: e.message }); }
  }
  db.markSource('news', 0, ok > 0, { error: ok ? null : 'Alle Nachrichtenquellen fehlgeschlagen' });
  const fresh = processItems(raw, { known, extraRegions }).filter((n) => !db.newsExists(n.id));
  for (const n of fresh) db.insertNews(n);
  if (fresh.length && aiEnabled()) {
    try {
      const res = await analyzeNews(fresh);
      for (const r of res) db.updateNewsAi(r.id, { temporal: r.relevant ? r.temporal : 'irrelevant', summary: r.summary, regions: r.regions });
    } catch (e) { log('[news] KI-Auswertung fehlgeschlagen:', e.message); }
  }
  if (fresh.length) log(`[news] ${fresh.length} neue relevante Meldungen`);
}

// ---------------------------------------------------------------- Bewertung
export function sourceHealth(locId, now = Date.now()) {
  const rows = db.listSourceStatus();
  const out = {};
  for (const src of ['warnings', 'observations', 'radar', 'models', 'mosmix']) {
    const r = rows.find((x) => x.source === src && x.location_id === locId);
    const last = r?.last_success ? Date.parse(r.last_success) : null;
    out[src] = { label: SOURCE_LABEL[src], lastSuccess: r?.last_success || null, lastError: r?.last_error || null, stale: !last || now - last > staleAfter[src] * 60e3 };
  }
  return out;
}

export function buildAssessment(loc, now = Date.now()) {
  const settings = db.getSettings();
  const m = db.latestSnapshot(loc.id, 'models');
  const mos = db.latestSnapshot(loc.id, 'mosmix');
  const obs = db.latestSnapshot(loc.id, 'observations');
  const rad = db.latestSnapshot(loc.id, 'radar');
  const health = sourceHealth(loc.id, now);
  // Messwerte nur verwenden, wenn aktuell (≤ 90 min)
  const current = obs && now - Date.parse(obs.data.timestamp || obs.fetchedAt) < 90 * 60e3 ? obs.data : null;
  const radar = rad && now - Date.parse(rad.fetchedAt) < 30 * 60e3 ? rad.data : null;
  const warnings = db.activeWarnings(loc.id).map((w) => ({ ...w, ...classifyWarning(w), level: classifyWarning(w).level }));
  const a = assess({
    location: loc, modelSeries: m?.data?.series || [], mosmix: mos?.data?.series || null,
    current, obsHourly: mos?.data?.observations || [], radar, warnings, settings, now, health,
  });
  a.warningsFresh = !health.warnings.stale;
  a.modelsFetchedAt = m?.fetchedAt || null;
  a.health = health;
  return a;
}

// Neubewertung + Änderungserkennung + Benachrichtigung
export async function reassess(loc, trigger) {
  const settings = db.getSettings();
  const prev = db.latestAssessment(loc.id);
  const curr = buildAssessment(loc);
  // Wenn Modelle fehlen: vorherige Modellgefahren übernehmen (niemals stille Entwarnung)
  if (!curr.families.length && prev?.hazards?.length) {
    curr.hazards = prev.hazards.map((h) => ({ ...h, notes: [...(h.notes || []), 'aus letzter verfügbarer Prognose übernommen'] }));
    curr.level = [curr.level, ...curr.hazards.map((h) => h.level)].reduce((a, b) => (['green', 'yellow', 'orange', 'red'].indexOf(b) > ['green', 'yellow', 'orange', 'red'].indexOf(a) ? b : a));
  }
  db.saveAssessment(loc.id, curr);
  if (!prev) {
    // Erstbewertung: nur Verlauf, gemeldet werden ausschließlich akute Lagen
    const first = detectChanges(null, curr, settings).filter((c) => ['red', 'orange'].includes(c.level));
    for (const c of first) db.saveChange(loc.id, c);
    if (first.length) await processChanges(loc, curr, first, settings);
    return;
  }
  let changes = detectChanges(prev, curr, settings);
  // Prognose-Änderungen nur bei neuem Modelllauf auswerten (vermeidet Flattern zwischen Radar-/Messläufen)
  const modelUpdate = trigger === 'models' || prev.modelsFetchedAt !== curr.modelsFetchedAt;
  const forecastKinds = new Set(['new', 'phase_change', 'escalation', 'earlier', 'more_snow', 'all_clear', 'all_clear_unconfirmed', 'colder']);
  if (!modelUpdate) changes = changes.filter((c) => !forecastKinds.has(c.kind));

  // Entwarnungs-Hysterese: Gefahr muss in zwei aufeinanderfolgenden Modellläufen fehlen
  const meta = db.getLocation(loc.id).meta;
  const pending = { ...(meta.pendingClear || {}) };
  if (modelUpdate) {
    const out = [];
    for (const c of changes) {
      if (c.kind === 'all_clear') { pending[c.hazard] = { change: c, since: curr.createdAt }; continue; }
      if (c.kind === 'new' && pending[c.hazard]) { delete pending[c.hazard]; continue; } // Gefahr wieder da → keine Meldung
      out.push(c);
    }
    for (const [hz, p] of Object.entries(pending)) {
      if (p.since === curr.createdAt) continue;
      const still = curr.hazards.find((h) => h.hazard === hz && ['orange', 'red'].includes(h.level));
      if (!still && curr.complete) out.push({ ...p.change, detail: `${p.change.detail} (in zwei aufeinanderfolgenden Prognoseläufen bestätigt)` });
      delete pending[hz];
    }
    changes = out;
    db.updateLocation(loc.id, { meta: { pendingClear: pending } });
  }
  for (const c of changes) db.saveChange(loc.id, c);
  if (changes.length) await processChanges(loc, curr, changes, settings);
}

// ---------------------------------------------------------------- Ausfallüberwachung
export async function jobHealth() {
  const settings = db.getSettings();
  const now = Date.now();
  for (const src of CRITICAL) {
    const rows = db.listSourceStatus().filter((r) => r.source === src);
    const locs = db.listLocations({ activeOnly: true });
    const staleLocs = locs.filter((l) => { const r = rows.find((x) => x.location_id === l.id); return !r?.last_success || now - Date.parse(r.last_success) > staleAfter[src] * 60e3; });
    const anyRow = rows.find((r) => r.outage_notified);
    if (staleLocs.length && rows.length && !anyRow) {
      const err = rows.find((r) => r.last_error)?.last_error || 'keine Daten';
      await notifySystem(`Ausfall: ${SOURCE_LABEL[src]}`, `Keine aktuellen Daten für ${staleLocs.map((l) => l.name).join(', ')} seit über ${staleAfter[src]} min. Letzter Fehler: ${err}. Die Bewertung ist eingeschränkt – bis zur Wiederherstellung gilt KEINE Entwarnung.`);
      for (const r of rows) db.setOutageNotified(src, r.location_id, true);
    } else if (!staleLocs.length && anyRow) {
      await notifySystem(`Wiederhergestellt: ${SOURCE_LABEL[src]}`, 'Die Datenquelle liefert wieder aktuelle Daten.', 'green');
      for (const r of rows) db.setOutageNotified(src, r.location_id, false);
    }
  }
  await flushDeferred(settings);
  // Tägliche Zusammenfassung
  if (settings.dailySummaryHour >= 0) {
    const h = berlinHour();
    if (h === settings.dailySummaryHour) await sendDailySummary(db.listLocations({ activeOnly: true }));
  }
  // Externer Totmann-Schalter (z. B. healthchecks.io): meldet, wenn der ganze Server ausfällt
  if (config.healthcheckPingUrl) {
    const allStale = CRITICAL.every((s) => db.listSourceStatus().filter((r) => r.source === s).every((r) => !r.last_success || now - Date.parse(r.last_success) > staleAfter[s] * 60e3));
    try { await fetchWithRetry(config.healthcheckPingUrl + (allStale ? '/fail' : ''), { retries: 1, timeoutMs: 10000 }); } catch { /* ignorieren */ }
  }
}

// ---------------------------------------------------------------- Scheduler
export function startScheduler() {
  const every = (name, min, fn, delayS = 0) => {
    setTimeout(() => { guarded(name, fn); setInterval(() => guarded(name, fn), min * 60e3); }, delayS * 1000);
  };
  // gestaffelter Start, damit die Quellen nicht gleichzeitig abgefragt werden
  every('models', intervals.models, jobModels, 1);
  every('mosmix', intervals.mosmix, jobMosmix, 15);
  every('observations', intervals.observations, jobObservations, 25);
  every('warnings', intervals.warnings, jobWarnings, 35);
  every('radar', intervals.radar, jobRadar, 45);
  every('news', intervals.news, jobNews, 60);
  every('health', 5, jobHealth, 120);
  setInterval(() => { try { db.prune(); } catch (e) { log('prune', e.message); } }, 6 * 3600e3);
  log('Scheduler gestartet');
}

export async function refreshLocation(loc) {
  // Sofortiger Abruf für neu angelegten Ort
  const one = async (src, fn) => { try { await fn(loc); db.markSource(src, loc.id, true); } catch (e) { db.markSource(src, loc.id, false, { error: e.message }); } };
  await one('models', async (l) => { const r = await fetchModels(l); db.saveSnapshot(l.id, 'models', r); });
  await one('mosmix', async (l) => { const r = await fetchHourly(l); db.saveSnapshot(l.id, 'mosmix', { series: r.mosmix.length ? { ...mosmixAsSeries(r.mosmix), station: r.mosmixStation } : null, observations: r.observations }); });
  await one('observations', async (l) => db.saveSnapshot(l.id, 'observations', await fetchCurrent(l)));
  await reassess(loc, 'models');
}
