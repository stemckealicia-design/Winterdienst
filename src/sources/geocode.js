// Ortssuche per Name, Postleitzahl oder Koordinaten.
// - Koordinaten ("52.27, 10.52" oder "52,27 10,52") werden direkt übernommen (kein externer Dienst).
// - Mit Open-Meteo-Schlüssel: Open-Meteo Geocoding (GeoNames).
// - Kostenloser Basisbetrieb: OpenStreetMap Nominatim (ODbL, Quellenangabe; Nutzungsrichtlinie: max. 1 Anfrage/s,
//   identifizierender User-Agent – passt zur seltenen, manuellen Ortsanlage).
import { config } from '../config.js';
import { fetchJson } from '../http.js';
import { geocode as openMeteoGeocode } from './openmeteo.js';

export function parseCoords(q) {
  const m = String(q).trim().match(/^(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.')); const lon = Number(m[2].replace(',', '.'));
  if (!(lat >= 47 && lat <= 55.5 && lon >= 5.5 && lon <= 15.5)) return null;
  return { name: `Punkt ${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon, admin: 'Koordinaten', postcode: null };
}

let lastNominatim = 0;
async function nominatim(query) {
  const wait = lastNominatim + 1100 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
  const isPlz = /^\d{5}$/.test(query.trim());
  const p = new URLSearchParams({ format: 'jsonv2', countrycodes: 'de', limit: '8', addressdetails: '1', 'accept-language': 'de' });
  if (isPlz) p.set('postalcode', query.trim()); else p.set('q', query);
  const json = await fetchJson(`https://nominatim.openstreetmap.org/search?${p}`, { retries: 1 });
  return (Array.isArray(json) ? json : []).map((r) => {
    const a = r.address || {};
    return {
      name: a.city || a.town || a.village || a.municipality || r.name || r.display_name.split(',')[0],
      lat: Number(r.lat), lon: Number(r.lon),
      admin: [a.county, a.state].filter(Boolean).join(', '), postcode: a.postcode || (isPlz ? query.trim() : null),
    };
  });
}

export async function geocode(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const c = parseCoords(q); if (c) return [c];
  // Ortssuche über Open-Meteo nur mit Schlüssel bzw. im Test – die eigene Instanz hat keine Ortssuche
  return ['commercial', 'noncommercial'].includes(config.openMeteoMode) ? openMeteoGeocode(q) : nominatim(q);
}
