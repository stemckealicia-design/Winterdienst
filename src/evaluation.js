// Automatische Auswertung: archivierte Prognosen ↔ gemessene Stundenwerte.
// Überprüft wird nur, was eine Messstation tatsächlich misst (Lufttemperatur in 2 m, Niederschlag).
// Ob es glatt war, kann keine Station feststellen – dafür bleiben die Rückmeldungen im Verlauf.
import * as db from './db.js';

const H = 3600e3;
const TZ = 'Europe/Berlin';
export const SOURCES = ['app', 'mosmix', 'metno'];
export const LEADS = [['0–6 h', 0, 6], ['6–24 h', 6, 24], ['24–48 h', 24, 48]];
const FROST = 0; // °C Lufttemperatur
const WET = 0.1; // mm/h

// Versatz Europe/Berlin gegenüber UTC in Minuten
function tzOffset(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60e3) * 60e3) / 60e3;
}
// Ortszeit (Berlin) → UTC-Millisekunden
export function localMs(y, m, d, h) {
  const guess = Date.UTC(y, m, d, h);
  let t = guess - tzOffset(guess) * 60e3;
  t = guess - tzOffset(t) * 60e3;
  return t;
}
const localDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms)); // JJJJ-MM-TT

// Archivierte Prognose → Liste { valid (ms), temp, precip }
function expand(run) {
  const t0 = Date.parse(run.t0 || run.series?.t0);
  const s = run.series || run;
  if (!Number.isFinite(t0) || !Array.isArray(s.h)) return [];
  return s.h.map((off, i) => ({ valid: t0 + off * H, temp: s.temp?.[i] ?? null, precip: s.precip?.[i] ?? null }));
}
const issued = (run) => Date.parse(run.issued || run.run);
const round1 = (v) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

// Kennzahlen je Quelle und Vorlaufzeit. Je Stunde und Vorlauf zählt nur der jüngste passende Lauf,
// damit häufig rechnende Quellen nicht stärker gewichtet werden.
function scores(runs, obs, now) {
  const out = {};
  for (const [label, lo, hi] of LEADS) {
    const best = new Map(); // valid → { lead, temp, precip }
    for (const run of runs) {
      const iss = issued(run);
      if (!Number.isFinite(iss)) continue;
      for (const p of expand(run)) {
        if (p.valid > now || !obs.has(p.valid)) continue;
        const lead = (p.valid - iss) / H;
        if (lead < lo || lead >= hi) continue;
        const prev = best.get(p.valid);
        if (!prev || lead < prev.lead) best.set(p.valid, { lead, temp: p.temp, precip: p.precip });
      }
    }
    let n = 0; let sum = 0; let abs = 0;
    const frost = { hit: 0, miss: 0, false: 0, n: 0 };
    const wet = { hit: 0, miss: 0, false: 0, n: 0 };
    for (const [valid, f] of best) {
      const o = obs.get(valid);
      if (f.temp !== null && o.temp !== null && o.temp !== undefined) {
        n++; sum += f.temp - o.temp; abs += Math.abs(f.temp - o.temp);
        const fc = f.temp <= FROST; const ob = o.temp <= FROST;
        frost.n++; if (fc && ob) frost.hit++; else if (!fc && ob) frost.miss++; else if (fc && !ob) frost.false++;
      }
      if (f.precip !== null && o.precip !== null && o.precip !== undefined) {
        const fc = f.precip >= WET; const ob = o.precip >= WET;
        wet.n++; if (fc && ob) wet.hit++; else if (!fc && ob) wet.miss++; else if (fc && !ob) wet.false++;
      }
    }
    out[label] = {
      hours: n, bias: n ? round1(sum / n) : null, mae: n ? round1(abs / n) : null,
      frostHours: frost.hit + frost.miss,
      frostDetected: pct(frost.hit, frost.hit + frost.miss), frostFalse: pct(frost.false, frost.hit + frost.false),
      wetHours: wet.hit + wet.miss,
      wetDetected: pct(wet.hit, wet.hit + wet.miss), wetFalse: pct(wet.false, wet.hit + wet.false),
    };
  }
  return out;
}

// Nächte (18–9 Uhr Ortszeit): gemessen ↔ Prognose, die um 17 Uhr vorlag (Zeitpunkt des Abendberichts)
function nightsOf(runsBy, obs, now, days) {
  const nights = [];
  const today = localDate(now);
  for (let k = 1; k <= days; k++) {
    const [y, m, d] = localDate(Date.parse(`${today}T12:00:00Z`) - k * 24 * H).split('-').map(Number);
    const start = localMs(y, m - 1, d, 18); const end = localMs(y, m - 1, d + 1, 9); const ref = localMs(y, m - 1, d, 17);
    if (end > now) continue;
    const hours = []; for (let t = start; t <= end; t += H) hours.push(t);
    const measured = hours.map((t) => obs.get(t)).filter((o) => o && o.temp !== null && o.temp !== undefined);
    const night = { date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, coverage: measured.length, hoursTotal: hours.length };
    if (measured.length) {
      const temps = measured.map((o) => o.temp);
      const firstFrost = hours.find((t) => obs.get(t)?.temp !== null && obs.get(t)?.temp !== undefined && obs.get(t).temp <= FROST);
      const wetCold = hours.filter((t) => { const o = obs.get(t); return o && o.temp !== null && o.temp <= 1 && (o.precip ?? 0) >= WET; });
      night.measured = {
        min: Math.min(...temps), frostHours: temps.filter((v) => v <= FROST).length, frostStart: firstFrost ? new Date(firstFrost).toISOString() : null,
        precip: round1(measured.reduce((a, o) => a + (o.precip || 0), 0)), wetColdHours: wetCold.length,
        station: measured.find((o) => o.station)?.station || null,
      };
    }
    night.forecasts = {};
    for (const src of SOURCES) {
      // jüngster Lauf, der um 17 Uhr vorlag und nicht älter als 12 Stunden ist
      const run = [...(runsBy[src] || [])].reverse().find((r) => issued(r) <= ref && issued(r) >= ref - 12 * H);
      if (!run) continue;
      const pts = expand(run).filter((p) => p.valid >= start && p.valid <= end && p.temp !== null);
      if (pts.length < hours.length * 0.6) continue;
      const first = pts.find((p) => p.temp <= FROST);
      const f = { issued: new Date(issued(run)).toISOString(), min: Math.min(...pts.map((p) => p.temp)), frostStart: first ? new Date(first.valid).toISOString() : null };
      if (src === 'app') {
        f.level = run.level || null; f.complete = run.complete !== false;
        f.hazards = (run.hazards || []).filter((h) => (!h.end || Date.parse(h.end) >= start) && (!h.start || Date.parse(h.start) <= end)).map((h) => h.hazard);
      }
      if (night.measured) {
        const fc = f.min <= FROST; const ob = night.measured.frostHours > 0;
        f.result = fc && ob ? 'hit' : !fc && ob ? 'miss' : fc && !ob ? 'false' : 'none';
        if (f.frostStart && night.measured.frostStart) f.startDiffH = Math.round((Date.parse(f.frostStart) - Date.parse(night.measured.frostStart)) / H);
      }
      night.forecasts[src] = f;
    }
    nights.push(night);
  }
  return nights;
}

export function evaluate(locationId, { days = 30, now = Date.now() } = {}) {
  days = Math.min(90, Math.max(3, Math.round(days) || 30));
  const since = new Date(now - (days + 3) * 24 * H).toISOString();
  const obs = new Map();
  for (const o of db.obsArchive(locationId, since)) obs.set(Date.parse(o.time), o);
  const runsBy = {}; const bySource = {};
  for (const src of SOURCES) {
    runsBy[src] = db.forecastArchive(locationId, src, since);
    bySource[src] = { runs: runsBy[src].length, leads: scores(runsBy[src], obs, now) };
  }
  const nights = nightsOf(runsBy, obs, now, Math.min(days, 21));
  return {
    locationId, days, generatedAt: new Date(now).toISOString(),
    observations: { hours: obs.size, first: obs.size ? new Date(Math.min(...obs.keys())).toISOString() : null },
    thresholds: { frost: FROST, wet: WET },
    sources: bySource,
    nights: nights.filter((n) => n.coverage > 0 || Object.keys(n.forecasts).length),
  };
}
