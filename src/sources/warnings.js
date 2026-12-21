import { fetchJson } from '../http.js';

// Einordnung amtlicher DWD-Warnungen in das vierstufige Ampelsystem des Winterdienstes.
// Zuordnung über den Ereignistext (robuster als feste Ereigniscodes).

const RULES = [
  { re: /GLATTEIS|GEFRIERENDER REGEN|EISREGEN/i, hazard: 'freezing_rain', base: 'red' },
  { re: /GLÄTTE|GLAETTE|ÄTTE|ÜBERFRIER/i, hazard: 'icy', base: 'orange', severe: 'red' },
  { re: /SCHNEEVERWEHUNG/i, hazard: 'snow', base: 'orange', severe: 'red' },
  { re: /SCHNEE/i, hazard: 'snow', base: 'orange', severe: 'red' },
  { re: /STRENGER FROST|FROST/i, hazard: 'frost', base: 'yellow' },
  { re: /TAUWETTER/i, hazard: 'thaw', base: 'yellow' },
];

export function classifyWarning(w) {
  const text = `${w.event || ''} ${w.headline || ''}`;
  const vorab = /VORABINFORMATION/i.test(text);
  for (const r of RULES) {
    if (r.re.test(text)) {
      const sev = (w.severity || '').toLowerCase();
      let level = r.base;
      if (r.severe && (sev === 'moderate' || sev === 'severe' || sev === 'extreme')) level = r.severe;
      if (vorab && level === 'red') level = 'orange';
      return { hazard: r.hazard, level, winter: true, vorab };
    }
  }
  return { hazard: 'other', level: 'green', winter: false, vorab };
}

// ---------------------------------------------------------------------------
// Primärquelle: DWD GeoServer WFS, Layer Warnungen_Gemeinden (amtliche Warnungen auf Gemeindeebene).
// Abfrage über eine kleine Bounding-Box um den Ort (Standard-WFS-Parameter).
// ---------------------------------------------------------------------------

export function wfsUrl(loc) {
  const d = 0.002;
  const p = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'dwd:Warnungen_Gemeinden',
    outputFormat: 'application/json',
    bbox: `${loc.lat - d},${loc.lon - d},${loc.lat + d},${loc.lon + d},urn:ogc:def:crs:EPSG::4326`,
  });
  return `https://maps.dwd.de/geoserver/dwd/ows?${p}`;
}

export function parseWfs(json) {
  const seen = new Map();
  for (const f of json.features || []) {
    const raw = f.properties || {};
    const p = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toUpperCase(), v]));
    if (p.STATUS && String(p.STATUS).toLowerCase() === 'test') continue;
    const id = String(p.IDENTIFIER || `${p.EVENT}-${p.ONSET}`);
    if (seen.has(id)) continue;
    seen.set(id, {
      id, event: p.EVENT, eventCode: p.EC_II != null ? String(p.EC_II) : null,
      severity: p.SEVERITY ? String(p.SEVERITY).toLowerCase() : null,
      urgency: p.URGENCY, certainty: p.CERTAINTY,
      onset: p.ONSET, expires: p.EXPIRES || null,
      headline: p.HEADLINE, description: p.DESCRIPTION, instruction: p.INSTRUCTION,
      area: p.AREADESC || p.NAME || null, source: 'DWD (GeoServer WFS)',
    });
  }
  return [...seen.values()];
}

export async function fetchWfsWarnings(loc) {
  const json = await fetchJson(wfsUrl(loc), { timeoutMs: 20000 });
  if (!json || !Array.isArray(json.features)) throw new Error('DWD WFS: unerwartetes Antwortformat');
  return parseWfs(json);
}
