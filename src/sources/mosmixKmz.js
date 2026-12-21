// DWD MOSMIX_L direkt von opendata.dwd.de (Einzelstation, KMZ = ZIP mit KML).
// Liefert die für Glätte wichtigen Elemente, die Bright Sky NICHT weiterreicht:
//   TG (Min. 5 cm über Boden, 12 h), T5cm, RRS1c (Neuschnee-Wasseräquivalent), wwF (gefrierender Niederschlag, %),
//   wwS (fester Niederschlag, %), R101 (> 0,1 mm/h, %).
// Pfadschema laut DWD-Open-Data-Struktur (über Quellcode von wetterdienst/dwdparse geprüft, live noch zu verifizieren):
//   https://opendata.dwd.de/weather/local_forecasts/mos/MOSMIX_L/single_stations/{ID}/kml/MOSMIX_L_LATEST_{ID}.kmz
// Lizenz: DWD Open Data, CC BY 4.0 – Quellenangabe „Deutscher Wetterdienst“.
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { fetchWithRetry } from '../http.js';

export const mosmixUrl = (id) => `https://opendata.dwd.de/weather/local_forecasts/mos/MOSMIX_L/single_stations/${id}/kml/MOSMIX_L_LATEST_${id}.kmz`;

// Minimaler ZIP-Leser (erster Eintrag; Methode 0 = gespeichert, 8 = deflate). Größen aus dem zentralen Verzeichnis.
export function unzipFirst(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('KMZ: kein ZIP-Verzeichnis');
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cdOff) !== 0x02014b50) throw new Error('KMZ: zentrales Verzeichnis ungültig');
  const method = buf.readUInt16LE(cdOff + 10);
  const compSize = buf.readUInt32LE(cdOff + 20);
  const localOff = buf.readUInt32LE(cdOff + 42);
  if (buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error('KMZ: lokaler Kopf ungültig');
  const start = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
  const data = buf.subarray(start, start + compSize);
  if (method === 0) return data;
  if (method === 8) return inflateRawSync(data);
  throw new Error(`KMZ: Kompression ${method} nicht unterstützt`);
}

const ELEMENTS = ['TTT', 'Td', 'TN', 'TX', 'T5cm', 'TG', 'RR1c', 'RRS1c', 'RRL1c', 'R101', 'wwP', 'wwS', 'wwF', 'wwL', 'wwM', 'ww', 'FF', 'N', 'SunD1'];

export function parseMosmixKml(xml) {
  const p = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false });
  const doc = p.parse(xml)?.kml?.Document;
  if (!doc) throw new Error('MOSMIX: kein KML-Dokument');
  const steps = [].concat(doc.ExtendedData?.ProductDefinition?.ForecastTimeSteps?.TimeStep || []).map((t) => new Date(String(t)).toISOString());
  const pm = [].concat(doc.Placemark || [])[0];
  if (!pm || !steps.length) throw new Error('MOSMIX: keine Zeitschritte/Station');
  const data = {};
  for (const f of [].concat(pm.ExtendedData?.Forecast || [])) {
    const name = f['@elementName'];
    if (!ELEMENTS.includes(name)) continue;
    data[name] = String(f.value ?? '').trim().split(/\s+/).map((v) => (v === '-' || v === '' ? null : Number(v)));
  }
  if (!data.TTT) throw new Error('MOSMIX: Element TTT fehlt');
  const [lon, lat, alt] = String(pm.Point?.coordinates || '').split(',').map(Number);
  return { stationId: String(pm.name), stationName: String(pm.description || pm.name), lat, lon, alt, issued: doc.ExtendedData?.ProductDefinition?.IssueTime || null, times: steps, data };
}

const K = (v) => (v == null ? null : Math.round((v - 273.15) * 10) / 10);

// In das gemeinsame Zeitreihenformat überführen (Familie 'mosmix', abhängig von ICON+IFS)
export function mosmixKmlAsSeries(m) {
  const d = m.data; const n = m.times.length;
  const g = (k) => d[k] || new Array(n).fill(null);
  const precip = g('RR1c'); const rrs = g('RRS1c'); const wwF = g('wwF'); const wwS = g('wwS'); const ww = g('ww');
  const snow = precip.map((p, i) => {
    if (rrs[i] != null) return rrs[i] * 0.7; // mm Wasseräquivalent → cm (grob 1:7, wie Open-Meteo)
    return p != null && (wwS[i] ?? 0) >= 50 ? p * 0.7 : 0;
  });
  return {
    model: 'mosmix', label: 'MOSMIX (DWD)', provider: 'DWD Open Data', family: 'mosmix', res: `Station ${m.stationName}`, range: '10 d', runs: '4× täglich (L)',
    station: m.stationName, stationId: m.stationId, issued: m.issued,
    times: m.times,
    temp: g('TTT').map(K), dew: g('Td').map(K), rh: new Array(n).fill(null),
    precip, prob: (d.R101 || g('wwP')),
    snow, rain: precip.map((p, i) => (p == null ? null : Math.max(0, p - (rrs[i] ?? (snow[i] / 0.7))))),
    showers: new Array(n).fill(0), snowDepth: new Array(n).fill(null),
    // gefrierender Niederschlag: Wahrscheinlichkeit wwF ≥ 40 % → als Code 66 kennzeichnen
    code: ww.map((c, i) => ((wwF[i] ?? 0) >= 40 && (precip[i] ?? 0) > 0 ? 66 : c)),
    // T5cm (5 cm über Boden) als Näherung der Oberflächentemperatur
    soil0: g('T5cm').map(K), surf: g('T5cm').map(K), fzl: new Array(n).fill(null),
    wind: g('FF').map((v) => (v == null ? null : Math.round(v * 3.6))), cloud: g('N'),
    freezingProb: wwF, solidProb: wwS, groundMin: g('TG').map(K),
    validUntil: m.times.at(-1) || null, derivedSnow: !d.RRS1c,
    dependsOn: ['dwd', 'ecmwf'],
    note: 'Statistische DWD-Stationsprognose (MOS) auf Basis von ICON und IFS',
  };
}

export async function fetchMosmixKmz(stationId) {
  if (!/^[A-Z0-9]{4,5}$/i.test(String(stationId || ''))) throw new Error('MOSMIX: ungültige Stationskennung');
  const res = await fetchWithRetry(mosmixUrl(stationId), { timeoutMs: 30000 });
  const buf = Buffer.from(await res.arrayBuffer());
  return parseMosmixKml(unzipFirst(buf).toString('latin1'));
}
