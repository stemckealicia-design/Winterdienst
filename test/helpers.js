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

// Minimales ZIP (ein Eintrag, deflate) – zum Nachbilden einer MOSMIX-KMZ in Tests
import { deflateRawSync, crc32 } from 'node:zlib';
export function makeZip(name, content) {
  const data = Buffer.from(content, 'latin1'); const comp = deflateRawSync(data); const fn = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(fn.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(fn.length, 28); cd.writeUInt32LE(0, 42);
  const cdOff = local.length + fn.length + comp.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + fn.length, 12); eocd.writeUInt32LE(cdOff, 16);
  return Buffer.concat([local, fn, comp, cd, fn, eocd]);
}

// MOSMIX-KML im DWD-Format (SIMULIERTE Werte). elements: { TTT: [...Kelvin], ... }
export function mosmixKml(times, elements, station = { id: '10348', name: 'BRAUNSCHWEIG', lon: 10.45, lat: 52.3, alt: 81 }) {
  const steps = times.map((t) => `<dwd:TimeStep>${t}</dwd:TimeStep>`).join('');
  const fc = Object.entries(elements).map(([k, v]) => `<dwd:Forecast dwd:elementName="${k}"><dwd:value>${v.map((x) => (x == null ? '-' : x)).join(' ')}</dwd:value></dwd:Forecast>`).join('');
  return `<?xml version="1.0" encoding="ISO-8859-1"?><kml:kml xmlns:dwd="https://opendata.dwd.de/weather/lib/pointforecast_dwd_extension_V1_0.xsd" xmlns:kml="http://www.opengis.net/kml/2.2"><kml:Document><kml:ExtendedData><dwd:ProductDefinition><dwd:IssueTime>${times[0]}</dwd:IssueTime><dwd:ForecastTimeSteps>${steps}</dwd:ForecastTimeSteps></dwd:ProductDefinition></kml:ExtendedData><kml:Placemark><kml:name>${station.id}</kml:name><kml:description>${station.name}</kml:description><kml:ExtendedData>${fc}</kml:ExtendedData><kml:Point><kml:coordinates>${station.lon},${station.lat},${station.alt}</kml:coordinates></kml:Point></kml:Placemark></kml:Document></kml:kml>`;
}
