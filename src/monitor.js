// Hintergrundüberwachung: unabhängig vom Browser, läuft im Serverprozess.
import { config, intervals, staleAfter } from './config.js';
import * as db from './db.js';
import { fetchModels } from './sources/openmeteo.js';
import { fetchCurrent, fetchHourly, fetchRadar, fetchAlerts, mosmixAsSeries, fetchStations, chooseStation } from './sources/brightsky.js';
import { archiveApp, archiveRun, archiveObs, threeHourKey } from './archive.js';
import { checkCoverage } from './sources/swsmos.js';
import { fetchMosmixKmz, mosmixKmlAsSeries } from './sources/mosmixKmz.js';
import { fetchMetNorway } from './sources/metno.js';
import { MODEL_CATALOG, DEFAULT_MODELS } from './sources/models.js';
import { runReports } from './report.js';
import { fetchRegionRadar, regionCenter } from './sources/regionRadar.js';
import { fetchWfsWarnings, classifyWarning, fetchRegionWarnings } from './sources/warnings.js';
import { DEFAULT_FEEDS, AUTOBAHN_ROADS, fetchFeed, fetchAutobahn, processItems } from './sources/news.js';
import { analyzeNews, aiEnabled } from './sources/newsAi.js';
import { assess } from './engine/risk.js';
import { detectChanges } from './engine/changes.js';
import { processChanges, flushDeferred, notifySystem } from './notify/notifier.js';
import { channelsConfigured } from './notify/channels.js';
import { fetchWithRetry } from './http.js';

const SOURCE_LABEL = {
  warnings: 'Amtliche DWD-Warnungen', observations: 'DWD-Stationsmessung', radar: 'DWD-Radar/Nowcast',
  models: 'Wettermodelle (Open-Meteo)', mosmix: 'DWD MOSMIX', metno: 'MET Norway', news: 'Regionale Nachrichten',
  regionRadar: 'Radarbild Region', mapWarnings: 'Warngebiete (Karte)', swsmos: 'DWD SWSMOS Straßenwetter',
};

// Betriebsart: Welche Quelle ist die primäre Prognose? Welche Modellfamilien werden erwartet?
export function sourcePlan() {
  const openMeteo = config.openMeteoMode !== 'off';
  const families = new Set(['mosmix']);
  if (openMeteo) for (const m of DEFAULT_MODELS) families.add(MODEL_CATALOG[m].family);
  if (config.metNorway) families.add('ecmwf');
  const forecast = [openMeteo && 'models', 'mosmix', config.metNorway && 'metno'].filter(Boolean);
  return {
    mode: config.openMeteoMode, openMeteo, metNorway: config.metNorway,
    // Eigene Instanz: Modelle ergänzen die DWD-Prognose; fällt die Instanz aus, bleibt MOSMIX die Hauptquelle
    primary: openMeteo && config.openMeteoMode !== 'selfhosted' ? 'models' : 'mosmix',
    forecast,
    sources: ['warnings', 'observations', 'radar', ...forecast],
    expected: [...families],
  };
}
// Ausfälle dieser Quellen werden aktiv gemeldet (abgeschaltete Quellen nie)
const critical = () => ['warnings', 'observations', sourcePlan().primary];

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

// Messstation je Ort einmal täglich neu wählen (Entfernung + Höhenunterschied); Ergebnis in loc.meta.obsStation
async function stationFor(loc) {
  const m = loc.meta.obsStation;
  if (m && Date.now() - Date.parse(m.checkedAt) < 24 * 3600e3) return m;
  try {
    const st = chooseStation(await fetchStations(loc), loc.meta.elevation ?? null);
    const v = st ? { dwdId: st.dwdId, name: st.name, distanceM: st.distanceM, heightM: st.heightM, nearest: st.nearest, checkedAt: new Date().toISOString() }
      : { dwdId: null, checkedAt: new Date().toISOString() };
    db.updateLocation(loc.id, { meta: { obsStation: v } });
    return v;
  } catch (e) { log(`[observations] Stationswahl ${loc.name}: ${e.message}`); return m || null; }
}

// Gezielt nur abweichen, wenn die Höhe eine andere als die nächstgelegene Station nahelegt; sonst Standardwahl
export async function fetchObservation(loc) {
  const st = await stationFor(loc);
  if (st?.dwdId && st.nearest) {
    try { return await fetchCurrent(loc, st.dwdId); } catch (e) { log(`[observations] Station ${st.name}: ${e.message} – nutze nächstgelegene`); }
  }
  return fetchCurrent(loc);
}

export async function jobObservations() {
  await perLocation('observations', async (loc, done) => {
    const cur = await fetchObservation(loc);
    db.saveSnapshot(loc.id, 'observations', cur);
    done(cur.timestamp);
    await reassess(loc, 'observations');
    return cur.timestamp;
  });
}

// Datenstand des Radars = jüngstes gemessenes Bild (die Bildfolge enthält auch die Stunde davor und ca. 1–2 h Vorhersage)
export function latestMeasured(frames = []) {
  const run = frames.map((f) => Date.parse(String(f.source || '').split('::').pop())).filter(Number.isFinite);
  if (run.length) return new Date(Math.max(...run)).toISOString();
  const past = frames.filter((f) => Date.parse(f.time) <= Date.now());
  return (past.at(-1) || frames[0])?.time;
}

export async function jobRadar() {
  await perLocation('radar', async (loc, done) => {
    const r = await fetchRadar(loc);
    db.saveSnapshot(loc.id, 'radar', r);
    const measured = latestMeasured(r.frames);
    done(measured);
    await reassess(loc, 'radar');
    return measured;
  });
}

export async function jobModels() {
  if (!sourcePlan().openMeteo) return; // kostenloser Basisbetrieb: Open-Meteo ist abgeschaltet
  await perLocation('models', async (loc, done) => {
    const { series, elevation } = await fetchModels(loc);
    db.saveSnapshot(loc.id, 'models', { series, elevation });
    done();
    await reassess(loc, 'models');
    return new Date().toISOString();
  });
}

// MOSMIX: Bright Sky (Stationsmessungen der letzten 24 h + MOSMIX-Grundwerte) und – wenn erreichbar –
// direkt die MOSMIX_L-KMZ des DWD mit Glätte-Elementen (wwF, RRS1c, T5cm, TG).
async function loadMosmix(loc) {
  const r = await fetchHourly(loc);
  let series = r.mosmix.length ? { ...mosmixAsSeries(r.mosmix), station: r.mosmixStation, origin: 'brightsky' } : null;
  const stationId = r.mosmixStationId || loc.meta.mosmixId;
  if (stationId) {
    try {
      const k = await fetchMosmixKmz(stationId);
      series = { ...mosmixKmlAsSeries(k), origin: 'dwd-kmz' };
      db.markSource('mosmix_kmz', loc.id, true, { dataTime: k.issued });
      if (loc.meta.mosmixId !== stationId) db.updateLocation(loc.id, { meta: { mosmixId: stationId } });
    } catch (e) {
      db.markSource('mosmix_kmz', loc.id, false, { error: e.message });
    }
  }
  db.saveSnapshot(loc.id, 'mosmix', { series, observations: r.observations });
  archiveObs(loc.id, r.observations);
  if (series) archiveRun(loc.id, 'mosmix', series.issued || null, series, { station: series.station || null, origin: series.origin || null });
  return series;
}

export async function jobMosmix() {
  const primary = sourcePlan().primary === 'mosmix';
  await perLocation('mosmix', async (loc, done) => {
    const series = await loadMosmix(loc);
    if (!series) throw new Error('keine MOSMIX-Prognose für den Ort');
    done(series.issued || series.times[0]);
    // im kostenlosen Betrieb ist MOSMIX die Hauptprognose → Neubewertung als Modelllauf
    await reassess(loc, primary ? 'models' : 'mosmix');
    return series.issued || series.times[0];
  });
}

export async function jobMetNorway() {
  if (!config.metNorway) return;
  await perLocation('metno', async (loc, done) => {
    const series = await fetchMetNorway(loc);
    db.saveSnapshot(loc.id, 'metno', { series });
    if (series.elevation != null && loc.meta.elevation !== series.elevation) db.updateLocation(loc.id, { meta: { elevation: series.elevation } });
    if (series.updatedAt) archiveRun(loc.id, 'metno', threeHourKey(series.updatedAt), series, { updatedAt: series.updatedAt });
    done(series.updatedAt);
    await reassess(loc, 'metno');
    return series.updatedAt;
  });
}

// Regionales Radarbild (für die Karte), um den Mittelpunkt der aktiven Orte
export async function jobRegionRadar() {
  const locs = db.listLocations({ activeOnly: true });
  if (!locs.length) return;
  try {
    const r = await fetchRegionRadar(locs);
    db.saveSnapshot(0, 'region_radar', r);
    db.markSource('regionRadar', 0, true, { dataTime: latestMeasured(r.frames) });
  } catch (e) { db.markSource('regionRadar', 0, false, { error: e.message }); log('[regionRadar]', e.message); }
}

// SWSMOS-Straßenwetter: tägliche Abdeckungsprüfung (Stationen nahe der Einsatzgebiete + Formatprobe)
export async function jobSwsmos() {
  try {
    const r = await checkCoverage(db.listLocations());
    db.saveSnapshot(0, 'swsmos_coverage', r);
    db.markSource('swsmos', 0, !r.probe.error, { error: r.probe.error, dataTime: r.probe.fileDate || null });
  } catch (e) { db.markSource('swsmos', 0, false, { error: e.message }); log('[swsmos]', e.message); }
}

// Warngebiete (Kreisebene) für die Karte – ergänzend zur ortsgenauen Warnabfrage
export async function jobMapWarnings() {
  const locs = db.listLocations({ activeOnly: true });
  if (!locs.length) return;
  const c = regionCenter(locs);
  try {
    const list = await fetchRegionWarnings(c, c.radiusKm);
    db.saveSnapshot(0, 'map_warnings', { center: c, warnings: list });
    db.markSource('mapWarnings', 0, true);
  } catch (e) { db.markSource('mapWarnings', 0, false, { error: e.message }); log('[mapWarnings]', e.message); }
}

export async function jobNews() {
  const settings = db.getSettings();
  const locs = db.listLocations();
  const areas = locs.filter((l) => l.active).map(({ name, lat, lon }) => ({ name, lat, lon }));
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
  const rejected = [];
  const fresh = processItems(raw, { known, areas, rejected }).filter((n) => !db.newsExists(n.id));
  // Nachvollziehbarkeit des Filters (Datenquellen): zuletzt verworfene winterrelevante Meldungen
  const seen = new Set();
  db.setMeta('news_filter', JSON.stringify({ at: new Date().toISOString(), rejected: rejected.filter((r) => !seen.has(r.title) && seen.add(r.title)).slice(0, 25) }));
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
  for (const src of sourcePlan().sources) {
    const r = rows.find((x) => x.source === src && x.location_id === locId);
    const last = r?.last_success ? Date.parse(r.last_success) : null;
    out[src] = { label: SOURCE_LABEL[src], lastSuccess: r?.last_success || null, lastError: r?.last_error || null, stale: !last || now - last > staleAfter[src] * 60e3 };
  }
  return out;
}

export function buildAssessment(loc, now = Date.now()) {
  const settings = db.getSettings();
  const plan = sourcePlan();
  const m = plan.openMeteo ? db.latestSnapshot(loc.id, 'models') : null;
  const mos = db.latestSnapshot(loc.id, 'mosmix');
  const met = plan.metNorway ? db.latestSnapshot(loc.id, 'metno') : null;
  const obs = db.latestSnapshot(loc.id, 'observations');
  const rad = db.latestSnapshot(loc.id, 'radar');
  const health = sourceHealth(loc.id, now);
  // Messwerte nur verwenden, wenn aktuell (≤ 90 min)
  const current = obs && now - Date.parse(obs.data.timestamp || obs.fetchedAt) < 90 * 60e3 ? obs.data : null;
  const radar = rad && now - Date.parse(rad.fetchedAt) < 30 * 60e3 ? rad.data : null;
  const warnings = db.activeWarnings(loc.id).map((w) => ({ ...w, ...classifyWarning(w), level: classifyWarning(w).level }));
  // Prognosen nur verwenden, solange sie nicht zu alt sind (12 h); MOSMIX als eigene (abhängige) Familie
  const fresh = (snap) => snap && now - Date.parse(snap.fetchedAt) < 12 * 3600e3;
  const mosSeries = fresh(mos) ? mos.data.series : null;
  const modelSeries = [
    ...(fresh(m) ? m.data.series || [] : []),
    ...(fresh(met) && met.data.series ? [met.data.series] : []),
    ...(mosSeries ? [mosSeries] : []),
  ];
  const a = assess({
    location: loc, modelSeries, mosmix: mosSeries,
    current, obsHourly: mos?.data?.observations || [], radar, warnings, settings, now,
    health: { ...health, models: health[plan.primary] }, expected: plan.expected,
  });
  a.warningsFresh = !health.warnings.stale;
  // Kennung des letzten Prognoselaufs (für Änderungserkennung nur bei neuem Lauf)
  a.modelsFetchedAt = [m?.fetchedAt, mos?.data?.series?.issued || mos?.fetchedAt, met?.data?.series?.updatedAt].filter(Boolean).join('|') || null;
  a.health = health;
  a.plan = { mode: plan.mode, primary: plan.primary };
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
  archiveApp(loc.id, curr);
  if (!prev) {
    // Erstbewertung: nur Verlauf, gemeldet werden ausschließlich akute Lagen
    const first = detectChanges(null, curr, settings).filter((c) => ['red', 'orange'].includes(c.level));
    for (const c of first) db.saveChange(loc.id, c);
    if (first.length) await processChanges(loc, curr, first, settings);
    return;
  }
  let changes = detectChanges(prev, curr, settings);
  // Prognose-Änderungen nur bei neuem Modelllauf auswerten (vermeidet Flattern zwischen Radar-/Messläufen)
  const modelUpdate = trigger === 'models' || trigger === 'metno' || prev.modelsFetchedAt !== curr.modelsFetchedAt;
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
  const CRITICAL = critical();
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
  // Abend-/Morgenbericht zu den eingestellten Uhrzeiten (je Tag höchstens einmal)
  try { await runReports(settings); } catch (e) { log('[report]', e.message); }
  // Externer Totmann-Schalter (z. B. healthchecks.io), unabhängig vom eigenen Versand:
  // bleibt der Ping aus, ist der Server ausgefallen; „/fail“ meldet veraltete Wetterdaten einer kritischen Quelle.
  if (config.healthcheckPingUrl) {
    const activeIds = new Set(db.listLocations({ activeOnly: true }).map((l) => l.id));
    const stale = CRITICAL.filter((s) => {
      const rows = db.listSourceStatus().filter((r) => r.source === s && activeIds.has(r.location_id));
      return rows.length && rows.some((r) => !r.last_success || now - Date.parse(r.last_success) > staleAfter[s] * 60e3);
    });
    const problems = stale.map((s) => `Veraltete Daten: ${SOURCE_LABEL[s] || s}`);
    // Zustellung prüfen – nur wenn Push genutzt wird (Benachrichtigungen sind optional; ohne Geräte kein Alarm)
    const ch = channelsConfigured();
    if (!ch.telegram && !ch.ntfy && ch.pushReady) {
      const devices = db.pushDevices();
      if (devices.length && devices.every((d) => d.fail_count >= 3)) problems.push('Push-Zustellung an alle Geräte gestört');
    }
    try { await fetchWithRetry(config.healthcheckPingUrl + (problems.length ? '/fail' : ''), { method: 'POST', body: problems.join('; ') || 'OK', retries: 1, timeoutMs: 10000 }); } catch { /* ignorieren */ }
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
  every('metno', intervals.metno, jobMetNorway, 20);
  every('regionRadar', intervals.regionRadar, jobRegionRadar, 50);
  every('mapWarnings', 10, jobMapWarnings, 55);
  every('observations', intervals.observations, jobObservations, 25);
  every('warnings', intervals.warnings, jobWarnings, 35);
  every('radar', intervals.radar, jobRadar, 45);
  every('news', intervals.news, jobNews, 60);
  every('health', 5, jobHealth, 120);
  every('swsmos', 24 * 60, jobSwsmos, 180);
  const prune = () => { try { db.prune(); } catch (e) { log('prune', e.message); } };
  setTimeout(prune, 4 * 60e3); // kurz nach dem Start (z. B. Verdichtung nach einem Update), dann alle 6 h
  setInterval(prune, 6 * 3600e3);
  log('Scheduler gestartet');
}

export async function refreshLocation(loc) {
  // Sofortiger Abruf für neu angelegten Ort
  const one = async (src, fn) => { try { await fn(loc); db.markSource(src, loc.id, true); } catch (e) { db.markSource(src, loc.id, false, { error: e.message }); } };
  if (sourcePlan().openMeteo) await one('models', async (l) => { const r = await fetchModels(l); db.saveSnapshot(l.id, 'models', r); });
  await one('mosmix', async (l) => { if (!await loadMosmix(l)) throw new Error('keine MOSMIX-Prognose'); });
  if (config.metNorway) await one('metno', async (l) => db.saveSnapshot(l.id, 'metno', { series: await fetchMetNorway(l) }));
  await one('observations', async (l) => db.saveSnapshot(l.id, 'observations', await fetchObservation(l)));
  await reassess(loc, 'models');
}
