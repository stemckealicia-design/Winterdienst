// Hilfsfunktionen für SIMULIERTE Testszenarien.
// Alle hier erzeugten Daten sind künstlich und ausschließlich für Tests bestimmt.
import { defaultSettings } from '../src/config.js';
import { MODEL_CATALOG } from '../src/sources/models.js';

export const NOW = Date.parse('2026-01-15T12:00:00Z');
export const H = 3600e3;
export const settings = structuredClone(defaultSettings);

// Erzeugt eine simulierte Modellzeitreihe: 24 h Vergangenheit + 72 h Zukunft
// fn(h) liefert für Stunde h relativ zu NOW die Werte.
export function simSeries(model, fn, { from = -24, to = 72 } = {}) {
  const meta = MODEL_CATALOG[model];
  const s = { model, ...meta, times: [], simulated: true };
  const keys = ['temp', 'dew', 'rh', 'precip', 'rain', 'showers', 'snow', 'snowDepth', 'code', 'prob', 'soil0', 'surf', 'fzl', 'wind', 'cloud'];
  for (const k of keys) s[k] = [];
  for (let h = from; h <= to; h++) {
    s.times.push(new Date(NOW + h * H).toISOString());
    const v = { temp: 5, dew: 0, rh: 70, precip: 0, rain: 0, showers: 0, snow: 0, snowDepth: 0, code: 3, prob: 0, soil0: 4, surf: null, fzl: 1000, wind: 10, cloud: 80, ...fn(h) };
    if (v.precip === 0 && (v.rain || v.snow)) v.precip = (v.rain || 0) + (v.snow || 0) / 0.7;
    for (const k of keys) s[k].push(v[k] ?? null);
  }
  s.validUntil = s.times.at(-1);
  return s;
}

export const FAMILY_MODELS = ['icon_d2', 'ecmwf_ifs025', 'gfs_seamless', 'meteofrance_seamless'];
export const loc = { id: 1, name: 'Braunschweig (Test)', lat: 52.27, lon: 10.52 };
export const health = { warnings: { stale: false }, models: { stale: false } };
