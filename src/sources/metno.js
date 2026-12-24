// MET Norway Locationforecast 2.0 (https://api.met.no/weatherapi/locationforecast/2.0/documentation)
// Frei nutzbar (auch gewerblich) mit Quellenangabe; identifizierender User-Agent ist Pflicht,
// Caching per If-Modified-Since wird erwartet. Außerhalb Skandinaviens basiert die Prognose auf ECMWF IFS.
import { config } from '../config.js';
import { fetchWithRetry } from '../http.js';

const cache = new Map(); // key → { lastModified, json }

export async function fetchMetNorway(loc) {
  const lat = Number(loc.lat).toFixed(4); const lon = Number(loc.lon).toFixed(4);
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat}&lon=${lon}`;
  const c = cache.get(url);
  const headers = { Accept: 'application/json', 'User-Agent': config.userAgent };
  if (c?.lastModified) headers['If-Modified-Since'] = c.lastModified;
  let json;
  try {
    const res = await fetchWithRetry(url, { headers, timeoutMs: 20000 });
    json = await res.json();
    cache.set(url, { lastModified: res.headers.get('last-modified'), json });
  } catch (e) {
    if (e.status === 304 && c) json = c.json; else throw e;
  }
  return normalizeMet(json);
}

export function normalizeMet(json) {
  const ts = json?.properties?.timeseries;
  if (!Array.isArray(ts) || !ts.length) throw new Error('MET Norway: keine Zeitreihe');
  const rows = ts.filter((t) => t.data?.next_1_hours); // nur stündliche Schritte
  const times = rows.map((t) => new Date(t.time).toISOString());
  const d = (t, k) => t.data.instant?.details?.[k] ?? null;
  const n1 = (t, k) => t.data.next_1_hours?.details?.[k] ?? null;
  const sym = rows.map((t) => t.data.next_1_hours?.summary?.symbol_code || '');
  const precip = rows.map((t) => n1(t, 'precipitation_amount'));
  const isSnow = (s) => /snow/.test(s) && !/sleet/.test(s);
  return {
    model: 'met_norway', label: 'MET Norway', provider: 'MET Norway', family: 'ecmwf', res: '≈ 9 km (ECMWF)', range: '≈ 2,5 d stündlich', runs: 'stündlich aktualisiert',
    note: 'Außerhalb Skandinaviens auf Basis von ECMWF IFS – zählt zur ECMWF-Familie',
    times,
    temp: rows.map((t) => d(t, 'air_temperature')), dew: rows.map((t) => d(t, 'dew_point_temperature')), rh: rows.map((t) => d(t, 'relative_humidity')),
    precip,
    // Niederschlagsart nur über das Wettersymbol verfügbar → Schnee als Wasseräquivalent × 0,7 cm abgeleitet
    snow: precip.map((p, i) => (p != null && isSnow(sym[i]) ? p * 0.7 : p != null && /sleet/.test(sym[i]) ? p * 0.35 : 0)),
    rain: precip.map((p, i) => (p != null && !isSnow(sym[i]) ? (/sleet/.test(sym[i]) ? p * 0.5 : p) : 0)),
    showers: times.map(() => 0), snowDepth: times.map(() => null),
    code: sym.map((s) => (/sleet/.test(s) ? 68 : /snow/.test(s) ? 73 : /rain/.test(s) ? 61 : /fog/.test(s) ? 45 : null)),
    prob: rows.map((t) => n1(t, 'probability_of_precipitation')),
    soil0: times.map(() => null), surf: times.map(() => null), fzl: times.map(() => null),
    wind: rows.map((t) => { const v = d(t, 'wind_speed'); return v == null ? null : v * 3.6; }),
    cloud: rows.map((t) => d(t, 'cloud_area_fraction')),
    validUntil: times.at(-1) || null, derivedSnow: true,
    updatedAt: json.properties.meta?.updated_at || null,
    // Geländehöhe des Punkts (Höhenmodell von MET Norway) – für die Wahl einer passenden Messstation
    elevation: Number.isFinite(json.geometry?.coordinates?.[2]) ? json.geometry.coordinates[2] : null,
  };
}
