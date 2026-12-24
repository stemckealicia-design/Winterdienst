// Prognose- und Messarchiv für die spätere automatische Auswertung (Prognose ↔ Messung).
// Kompakt gespeichert: Stundenwerte als Reihen mit Stunden-Versatz zum Startzeitpunkt, auf 0,1 gerundet.
import * as db from './db.js';

const r1 = (v) => (v === null || v === undefined || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
const H = 3600e3;

// Stundenreihe einer Prognose (Open-Meteo-/MOSMIX-/MET-Format) ab „from“ für „hours“ Stunden
export function compactSeries(series, from = Date.now(), hours = 72, keys = ['temp', 'dew', 'precip', 'snow', 'prob', 'groundMin', 'surf', 'soil0', 'freezingProb', 'code']) {
  const times = series?.times || [];
  const idx = times.map((t, i) => [Date.parse(t), i]).filter(([t]) => t >= from - H && t <= from + hours * H);
  if (!idx.length) return null;
  const t0 = idx[0][0];
  const out = { t0: new Date(t0).toISOString(), h: idx.map(([t]) => Math.round((t - t0) / H)) };
  for (const k of keys) {
    const arr = series[k];
    if (!Array.isArray(arr)) continue;
    const vals = idx.map(([, i]) => r1(arr[i]));
    if (vals.some((v) => v !== null)) out[k] = vals;
  }
  return out;
}

// Eigene Bewertung als Prognose: Stufe, Gefahrenfenster, Frostbeginn, Stundenwerte 48 h
export function appForecast(a) {
  const hourly = (a.hourly || []).slice(0, 49);
  const firstFrost = hourly.find((h) => h.temp !== null && h.temp !== undefined && h.temp <= 0);
  const firstGroundFrost = hourly.find((h) => h.ground !== null && h.ground !== undefined && h.ground <= 0);
  const series = {
    times: hourly.map((h) => h.time),
    temp: hourly.map((h) => h.temp), tempMin: hourly.map((h) => h.tempMin), tempMax: hourly.map((h) => h.tempMax),
    dew: hourly.map((h) => h.dew), ground: hourly.map((h) => h.ground), precip: hourly.map((h) => h.precip),
    snow: hourly.map((h) => h.snow), prob: hourly.map((h) => h.prob),
  };
  return {
    level: a.level, complete: !!a.complete, basis: a.basis ? { rating: a.basis.rating, independent: a.basis.independent } : null,
    dangerStart: a.dangerStart || null,
    hazards: (a.hazards || []).map((h) => ({ hazard: h.hazard, level: h.level, start: h.start || null, end: h.end || null, confidence: h.confidence || null, agreement: h.agreement ? `${h.agreement.detect}/${h.agreement.available}` : null })),
    measured: (a.measured || []).map((m) => ({ hazard: m.hazard, level: m.level })),
    official: (a.official || []).map((w) => ({ event: w.event || w.headline || null, level: w.level, onset: w.onset || null, expires: w.expires || null })),
    frostStart: firstFrost?.time || null, groundFrostStart: firstGroundFrost?.time || null,
    series: series.times.length ? compactSeries(series, Date.parse(series.times[0]), 48, ['temp', 'tempMin', 'tempMax', 'dew', 'ground', 'precip', 'snow', 'prob']) : null,
  };
}

export const hourKey = (ms = Date.now()) => new Date(Math.floor(ms / H) * H).toISOString();
// MET Norway aktualisiert stündlich → höchstens ein archivierter Lauf je 3 Stunden
export const threeHourKey = (iso) => new Date(Math.floor(Date.parse(iso) / (3 * H)) * 3 * H).toISOString();

export function archiveApp(locId, a) {
  try { db.archiveForecast(locId, 'app', hourKey(Date.parse(a.createdAt) || Date.now()), appForecast(a), { replace: true }); } catch (e) { console.log('[archiv] app', e.message); }
}
export function archiveRun(locId, source, run, series, extra = {}) {
  if (!run || !series) return;
  const c = compactSeries(series, Date.now(), 72);
  if (c) try { db.archiveForecast(locId, source, run, { ...extra, ...c }); } catch (e) { console.log(`[archiv] ${source}`, e.message); }
}
// Stündliche Messwerte (Bright Sky /weather, Vergangenheit) mit Herkunftsstation
export function archiveObs(locId, observations = []) {
  const rows = observations.filter((o) => o.time && Date.parse(o.time) <= Date.now()).map((o) => ({
    time: o.time,
    payload: { temp: r1(o.temp), dew: r1(o.dew), rh: o.rh ?? null, precip: r1(o.precip), condition: o.condition || null, station: o.station || null, ...(o.stations ? { stations: o.stations } : {}) },
  }));
  if (rows.length) try { db.archiveObservations(locId, rows); } catch (e) { console.log('[archiv] Messung', e.message); }
}
