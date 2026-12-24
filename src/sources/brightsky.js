// Bright Sky (https://brightsky.dev): freie JSON-API auf Basis der DWD-Open-Data
// (Stationsmessungen, MOSMIX-Vorhersagen, CAP-Warnungen, RADOLAN/RV-Radar).
// Daten: © Deutscher Wetterdienst, Nutzung nach GeoNutzV / CC BY 4.0.
import { fetchJson } from '../http.js';

const BASE = 'https://api.brightsky.dev';

// Herkunft je Messgröße: Bright Sky füllt fehlende Werte der Hauptstation aus Nachbarstationen auf
// (fallback_source_ids: Messgröße → Quelle). Damit wird sichtbar, aus welcher Station jeder Wert wirklich stammt.
const PARAMS = { temp: 'temperature', dew: 'dew_point', rh: 'relative_humidity', precip60: 'precipitation_60', precip10: 'precipitation_10', condition: 'condition', visibility: 'visibility', wind: 'wind_speed_10', precip: 'precipitation' };
const stationOf = (s) => (s ? { id: s.id ?? null, dwdId: s.dwd_station_id || null, name: s.station_name || null, distanceM: s.distance ?? null, heightM: s.height ?? null, type: s.observation_type || null } : null);
export function originOf(record, sources, keys) {
  const byId = Object.fromEntries((sources || []).map((x) => [x.id, x]));
  const fb = record.fallback_source_ids || {};
  const out = {};
  for (const k of keys) {
    const p = PARAMS[k];
    if (record[p] === null || record[p] === undefined) continue;
    out[k] = stationOf(byId[fb[p] ?? record.source_id]);
  }
  return out;
}

// --- Aktuelle Messung (DWD-Station, 10/30/60-Minuten-Niederschlag) ---
// stationId: gezielt gewählte DWD-Station (siehe chooseStation); sonst wählt Bright Sky die nächstgelegene.
export async function fetchCurrent(loc, stationId = null) {
  const p = new URLSearchParams(stationId ? { dwd_station_id: stationId } : { lat: String(loc.lat), lon: String(loc.lon), max_dist: '50000' });
  const json = await fetchJson(`${BASE}/current_weather?${p}`);
  const w = json.weather;
  if (!w) throw new Error('Bright Sky: keine aktuelle Messung');
  const src = (json.sources || []).find((s) => s.id === w.source_id) || json.sources?.[0] || {};
  const origin = originOf(w, json.sources, ['temp', 'dew', 'rh', 'precip60', 'condition', 'visibility', 'wind']);
  // Entfernung immer zum Einsatzgebiet (bei gezielter Stationswahl liefert die API keine Entfernung)
  for (const o of Object.values(origin)) {
    const s = (json.sources || []).find((x) => x.id === o?.id);
    if (o && s?.lat != null) o.distanceM = Math.round(distM(loc, s));
  }
  return {
    timestamp: w.timestamp,
    temp: w.temperature, dew: w.dew_point, rh: w.relative_humidity,
    precip10: w.precipitation_10, precip30: w.precipitation_30, precip60: w.precipitation_60,
    condition: w.condition, visibility: w.visibility, wind: w.wind_speed_10,
    station: src.station_name || null, distanceM: origin.temp?.distanceM ?? src.distance ?? null, observationType: src.observation_type || null,
    origin, chosenStation: stationId || null,
  };
}

export const distM = (a, b) => {
  const R = 6371e3; const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r; const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// --- Stationswahl: Messstationen im Umkreis mit Entfernung und Höhe ---
export async function fetchStations(loc, maxDistM = 40000) {
  const p = new URLSearchParams({ lat: String(loc.lat), lon: String(loc.lon), max_dist: String(maxDistM) });
  const json = await fetchJson(`${BASE}/sources?${p}`);
  return (json.sources || []).map((s) => ({ ...stationOf(s), lat: s.lat, lon: s.lon, lastRecord: s.last_record || null }));
}

// Beste Station: nächstgelegene aktuelle Messstation; Höhenunterschiede zählen mit (100 m ≈ 10 km), damit z. B.
// für Harzrand-Orte keine Gipfelstation gewählt wird. Ohne bekannte Ortshöhe zählt nur die Entfernung.
export function chooseStation(stations, elevation = null, now = Date.now()) {
  const live = stations.filter((s) => ['synop', 'current'].includes(s.type) && s.dwdId && (!s.lastRecord || now - Date.parse(s.lastRecord) < 6 * 3600e3));
  if (!live.length) return null;
  const score = (s) => (s.distanceM ?? 1e9) / 1000 + (elevation != null && s.heightM != null ? Math.max(0, Math.abs(s.heightM - elevation) - 50) / 10 : 0);
  const best = [...live].sort((a, b) => score(a) - score(b))[0];
  const nearest = [...live].sort((a, b) => (a.distanceM ?? 1e9) - (b.distanceM ?? 1e9))[0];
  return { ...best, nearest: nearest.dwdId === best.dwdId ? null : { name: nearest.name, distanceM: nearest.distanceM, heightM: nearest.heightM } };
}

// --- Stündliche Werte: gemessene Vergangenheit + MOSMIX-Prognose ---
export async function fetchHourly(loc, hoursBack = 24, hoursAhead = 168) {
  const now = Date.now();
  const p = new URLSearchParams({
    lat: String(loc.lat), lon: String(loc.lon),
    date: new Date(now - hoursBack * 3600e3).toISOString(),
    last_date: new Date(now + hoursAhead * 3600e3).toISOString(),
    tz: 'Etc/UTC', max_dist: '50000',
  });
  const json = await fetchJson(`${BASE}/weather?${p}`);
  const srcType = Object.fromEntries((json.sources || []).map((s) => [s.id, s]));
  const obs = []; const fc = [];
  for (const w of json.weather || []) {
    const s = srcType[w.source_id] || {};
    const row = {
      time: new Date(w.timestamp).toISOString(), temp: w.temperature, dew: w.dew_point, rh: w.relative_humidity,
      precip: w.precipitation, condition: w.condition, prob: w.precipitation_probability ?? null,
      station: s.station_name, type: s.observation_type,
    };
    if (s.observation_type !== 'forecast') {
      // Station je Messgröße nur vermerken, wenn sie von der Hauptstation abweicht
      const o = originOf(w, json.sources, ['temp', 'dew', 'precip', 'condition']);
      const diff = Object.fromEntries(Object.entries(o).filter(([, v]) => v && v.name !== s.station_name).map(([k, v]) => [k, v.name]));
      if (Object.keys(diff).length) row.stations = diff;
    }
    (s.observation_type === 'forecast' ? fc : obs).push(row);
  }
  const fsrc = (json.sources || []).find((s) => s.observation_type === 'forecast');
  return { observations: obs, mosmix: fc, mosmixStation: fsrc?.station_name || null, mosmixStationId: fsrc?.wmo_station_id || fsrc?.dwd_station_id || null };
}

// MOSMIX als Zeitreihe im gleichen Format wie Open-Meteo-Modelle (eingeschränkte Parameter).
export function mosmixAsSeries(mosmix) {
  const times = mosmix.map((r) => r.time);
  const pick = (k) => mosmix.map((r) => (r[k] === undefined ? null : r[k]));
  const cond = pick('condition');
  const precip = pick('precip');
  return {
    model: 'mosmix', label: 'MOSMIX', provider: 'DWD', family: 'mosmix', res: 'Stationsprognose', range: '10 d', runs: 'stündlich',
    times, temp: pick('temp'), dew: pick('dew'), rh: pick('rh'), precip, prob: pick('prob'),
    // MOSMIX liefert keine Schneemenge, nur eine Wetterlage; Schneehinweis aus 'condition'
    snow: cond.map((c, i) => (c === 'snow' && precip[i] != null ? precip[i] * 0.7 : 0)), // ≈ mm Wasser → cm Neuschnee (grob 1:7)
    rain: cond.map((c, i) => (c === 'rain' || c === 'sleet' ? precip[i] : 0)),
    showers: times.map(() => 0), snowDepth: times.map(() => null),
    code: cond.map((c) => ({ snow: 73, sleet: 68, rain: 61, hail: 99, thunderstorm: 95, fog: 45 }[c] ?? null)),
    soil0: times.map(() => null), fzl: times.map(() => null), wind: times.map(() => null), cloud: times.map(() => null),
    validUntil: times.at(-1) || null,
    derivedSnow: true,
    // MOSMIX ist eine Statistik auf ICON + IFS → nicht unabhängig, wenn diese Familien verfügbar sind
    dependsOn: ['dwd', 'ecmwf'],
    note: 'Statistische DWD-Stationsprognose auf Basis von ICON und IFS',
  };
}

// --- Radar: 5-Minuten-Niederschlag inkl. ca. 2 h Vorhersage (DWD RV-Produkt) ---
// precipitation_5: Einheit 0,01 mm / 5 min. Ausgewertet wird ein Umkreis um den Ort.
export async function fetchRadar(loc, distanceM = 15000) {
  const p = new URLSearchParams({ lat: String(loc.lat), lon: String(loc.lon), distance: String(distanceM), format: 'plain' });
  const json = await fetchJson(`${BASE}/radar?${p}`, { timeoutMs: 30000 });
  const frames = json.radar || [];
  if (!frames.length) throw new Error('Bright Sky: keine Radardaten');
  const pos = json.latlon_position || null;
  const out = frames.map((f) => {
    const grid = f.precipitation_5 || [];
    let max = 0; let sum = 0; let n = 0; let wet = 0; let atPoint = null;
    grid.forEach((row, y) => row.forEach((v, x) => {
      const mm = (v || 0) / 100;
      if (mm > max) max = mm; sum += mm; n++; if (mm >= 0.05) wet++;
      if (pos && Math.round(pos.x) === x && Math.round(pos.y) === y) atPoint = mm;
    }));
    return { time: new Date(f.timestamp).toISOString(), source: f.source, maxMm5: max, meanMm5: n ? sum / n : 0, wetShare: n ? wet / n : 0, atPointMm5: atPoint };
  });
  return { frames: out, radiusKm: distanceM / 1000 };
}

// --- Amtliche DWD-Warnungen (CAP) für den Ort ---
export async function fetchAlerts(loc) {
  const p = new URLSearchParams({ lat: String(loc.lat), lon: String(loc.lon) });
  const json = await fetchJson(`${BASE}/alerts?${p}`);
  return {
    warnCellId: json.location?.warn_cell_id ?? null,
    warnCellName: json.location?.name ?? null,
    alerts: (json.alerts || []).map((a) => ({
      id: String(a.alert_id || a.id), status: a.status, event: a.event_de || a.event_en, eventCode: a.event_code != null ? String(a.event_code) : null,
      severity: a.severity, urgency: a.urgency, certainty: a.certainty,
      onset: a.onset || a.effective, expires: a.expires,
      headline: a.headline_de || a.headline_en, description: a.description_de || a.description_en,
      instruction: a.instruction_de || a.instruction_en, source: 'DWD (via Bright Sky)',
    })),
  };
}
