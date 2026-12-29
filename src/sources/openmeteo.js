// Open-Meteo Forecast-API: mehrere unabhängige numerische Wettermodelle in einem Abruf.
// Doku: https://open-meteo.com/en/docs
// Gewerbliche Nutzung: eigene Instanz (OPEN_METEO_URL) oder API-Schlüssel (customer-api.open-meteo.com).
import { config } from '../config.js';
import { fetchJson } from '../http.js';
import { MODEL_CATALOG, DEFAULT_MODELS } from './models.js';

export const HOURLY_VARS = [
  'temperature_2m', 'dew_point_2m', 'relative_humidity_2m',
  'precipitation', 'rain', 'showers', 'snowfall', 'snow_depth',
  'weather_code', 'precipitation_probability', 'soil_temperature_0cm', 'surface_temperature',
  'freezing_level_height', 'wind_speed_10m', 'cloud_cover',
];

const KEY_MAP = {
  temperature_2m: 'temp', dew_point_2m: 'dew', relative_humidity_2m: 'rh',
  precipitation: 'precip', rain: 'rain', showers: 'showers', snowfall: 'snow', snow_depth: 'snowDepth',
  weather_code: 'code', precipitation_probability: 'prob', soil_temperature_0cm: 'soil0', surface_temperature: 'surf',
  freezing_level_height: 'fzl', wind_speed_10m: 'wind', cloud_cover: 'cloud',
};

export function buildUrl(loc, models = DEFAULT_MODELS) {
  const own = config.openMeteoUrl;
  const host = own || (config.openMeteoApiKey ? 'https://customer-api.open-meteo.com' : 'https://api.open-meteo.com');
  const p = new URLSearchParams({
    latitude: String(loc.lat), longitude: String(loc.lon),
    hourly: HOURLY_VARS.join(','), models: models.join(','),
    timezone: 'GMT', timeformat: 'unixtime', past_days: '1', forecast_days: '7',
    wind_speed_unit: 'kmh',
  });
  if (config.openMeteoApiKey && !own) p.set('apikey', config.openMeteoApiKey);
  return `${host}/v1/forecast?${p}`;
}

// Wandelt die Open-Meteo-Antwort in je eine Zeitreihe pro Modell um.
// Bei mehreren Modellen hängt Open-Meteo den Modellnamen an jede Variable an (z. B. temperature_2m_icon_d2).
export function normalize(json, models = DEFAULT_MODELS) {
  const h = json.hourly || {};
  const times = (h.time || []).map((t) => new Date(t * 1000).toISOString());
  const out = [];
  for (const m of models) {
    const series = { model: m, ...MODEL_CATALOG[m], times };
    let any = false;
    for (const v of HOURLY_VARS) {
      const arr = h[`${v}_${m}`] ?? (models.length === 1 ? h[v] : undefined);
      series[KEY_MAP[v]] = arr ? arr.map((x) => (x === null || x === undefined ? null : Number(x))) : times.map(() => null);
      if (v === 'temperature_2m' && arr && arr.some((x) => x !== null)) any = true;
    }
    if (!any) continue; // Modell liefert für diesen Ort/Zeitraum keine Daten
    let last = -1;
    series.temp.forEach((x, i) => { if (x !== null) last = i; });
    series.validUntil = last >= 0 ? times[last] : null;
    out.push(series);
  }
  return out;
}

export async function fetchModels(loc, models = DEFAULT_MODELS) {
  // Eigene Instanz: nach einem Neustart lädt sie die Daten erst nach (erste Abfrage bis ca. 1 min)
  const json = await fetchJson(buildUrl(loc, models), config.openMeteoUrl ? { timeoutMs: 90000, retries: 2 } : { timeoutMs: 30000 });
  if (json.error) throw new Error(`Open-Meteo: ${json.reason}`);
  const series = normalize(json, models);
  if (series.length === 0) throw new Error('Open-Meteo: kein Modell lieferte Daten');
  return { series, elevation: json.elevation };
}

// Geokodierung von Ortsnamen/PLZ (Open-Meteo Geocoding, basiert auf GeoNames)
export async function geocode(query) {
  const p = new URLSearchParams({ name: query, count: '8', language: 'de', countryCode: 'DE', format: 'json' });
  const json = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?${p}`, { retries: 1 });
  return (json.results || []).map((r) => ({
    name: r.name, lat: r.latitude, lon: r.longitude,
    admin: [r.admin3, r.admin2, r.admin1].filter(Boolean).join(', '),
    postcode: r.postcodes?.[0] || null,
  }));
}
