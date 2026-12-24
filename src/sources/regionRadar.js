// Regionales Radarbild für die Karte: DWD-Radar (RV-Produkt, 5-Minuten-Takt inkl. ca. 2 h Vorhersage) über Bright Sky.
// Nur echte Messwerte/Nowcast – keine dekorative Darstellung. Gitter ca. 1 km (RADOLAN), für die Karte auf 2 km verdichtet.
import { fetchJson } from '../http.js';

const BASE = 'https://api.brightsky.dev';
const KM_LAT = 111.32;

export function regionCenter(locs) {
  const lat = locs.reduce((s, l) => s + l.lat, 0) / locs.length;
  const lon = locs.reduce((s, l) => s + l.lon, 0) / locs.length;
  const kmLon = KM_LAT * Math.cos((lat * Math.PI) / 180);
  const maxKm = Math.max(...locs.map((l) => Math.hypot((l.lat - lat) * KM_LAT, (l.lon - lon) * kmLon)));
  return { lat, lon, radiusKm: Math.min(150, Math.max(45, Math.ceil(maxKm + 30))) };
}

// Ecken der Gitter-Bounding-Box aus dem GeoJSON-Polygon bestimmen (Reihenfolge der API nicht vorausgesetzt)
// Akzeptiert Polygon ([[[lon,lat],…]]) ebenso wie eine einfache Punktliste ([[lon,lat],…]) – Bright Sky liefert je nach Version beides
export function corners(geometry) {
  let ring = geometry?.coordinates || [];
  while (Array.isArray(ring?.[0]?.[0])) ring = ring[0];
  const pts = (Array.isArray(ring?.[0]) ? ring : []).slice(0, 4).map(([lon, lat]) => ({ lat, lon }));
  if (pts.length < 4) return null;
  const byLat = [...pts].sort((a, b) => b.lat - a.lat);
  const [n1, n2] = byLat.slice(0, 2).sort((a, b) => a.lon - b.lon);
  const [s1, s2] = byLat.slice(2).sort((a, b) => a.lon - b.lon);
  return { nw: n1, ne: n2, sw: s1, se: s2 };
}

// Bilineare Zuordnung Gitterzelle → Koordinate (für ≤ 300 km ausreichend genau)
export function cellToLatLon(c, w, h, x, y, flip = false) {
  const u = (x + 0.5) / w; let v = (y + 0.5) / h; if (flip) v = 1 - v;
  const top = { lat: c.nw.lat + (c.ne.lat - c.nw.lat) * u, lon: c.nw.lon + (c.ne.lon - c.nw.lon) * u };
  const bot = { lat: c.sw.lat + (c.se.lat - c.sw.lat) * u, lon: c.sw.lon + (c.se.lon - c.sw.lon) * u };
  return { lat: top.lat + (bot.lat - top.lat) * v, lon: top.lon + (bot.lon - top.lon) * v };
}

// Niederschlagsschwerpunkt (km relativ zum Zentrum) – Grundlage der Zugrichtung
function centroid(grid, geo) {
  let sx = 0; let sy = 0; let sw = 0; let wet = 0;
  for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[y].length; x++) {
    const v = grid[y][x]; if (v < 5) continue; // < 0,05 mm/5 min ignorieren
    const p = geo(x, y); sx += p.x * v; sy += p.y * v; sw += v; wet++;
  }
  return wet >= 15 ? { x: sx / sw, y: sy / sw, wet } : null;
}

export function processRadar(json, center, step = 2) {
  const frames = json.radar || [];
  if (!frames.length) throw new Error('Bright Sky: keine Radardaten');
  const c = corners(json.geometry);
  const h0 = frames[0].precipitation_5.length; const w0 = frames[0].precipitation_5[0]?.length || 0;
  if (!c || !h0 || !w0) throw new Error('Radar: Gittergeometrie fehlt');
  // Ausrichtung prüfen: angefragter Punkt muss an latlon_position liegen (sonst Gitter vertikal gespiegelt)
  let flip = false; let geoCheckKm = null;
  if (json.latlon_position) {
    const kmLon = KM_LAT * Math.cos((center.lat * Math.PI) / 180);
    const err = (f) => { const p = cellToLatLon(c, w0, h0, json.latlon_position.x, json.latlon_position.y, f); return Math.hypot((p.lat - center.lat) * KM_LAT, (p.lon - center.lon) * kmLon); };
    const e0 = err(false); const e1 = err(true);
    flip = e1 < e0; geoCheckKm = Math.round(Math.min(e0, e1) * 10) / 10;
  }
  const kmLon = KM_LAT * Math.cos((center.lat * Math.PI) / 180);
  const toKm = (x, y) => { const p = cellToLatLon(c, w0, h0, x, y, flip); return { x: (p.lon - center.lon) * kmLon, y: (p.lat - center.lat) * KM_LAT }; };
  const w = Math.ceil(w0 / step); const h = Math.ceil(h0 / step);
  const out = frames.map((f) => {
    const g = f.precipitation_5;
    const bytes = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0;
      for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) m = Math.max(m, g[y * step + dy]?.[x * step + dx] || 0);
      bytes[y * w + x] = Math.min(255, Math.round(m)); // Einheit 0,01 mm / 5 min
    }
    return { time: new Date(f.timestamp).toISOString(), source: f.source, data: Buffer.from(bytes).toString('base64'), cent: centroid(g, toKm) };
  });
  // Zugrichtung aus Schwerpunktverschiebung der letzten ~30 min gemessener Bilder
  const now = Date.now();
  const past = out.filter((f) => Date.parse(f.time) <= now + 2.5 * 60e3 && f.cent);
  let motion = null;
  if (past.length >= 2) {
    const a = past.find((f) => Date.parse(past.at(-1).time) - Date.parse(f.time) <= 35 * 60e3) || past[0];
    const b = past.at(-1);
    const dtH = (Date.parse(b.time) - Date.parse(a.time)) / 3600e3;
    if (dtH >= 0.25) {
      const dx = b.cent.x - a.cent.x; const dy = b.cent.y - a.cent.y;
      const speed = Math.hypot(dx, dy) / dtH;
      if (speed >= 3 && speed <= 150) motion = { towardsDeg: Math.round(((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360), speedKmh: Math.round(speed), basis: 'Verschiebung des Niederschlagsschwerpunkts (Näherung)' };
    }
  }
  for (const f of out) delete f.cent;
  return {
    center, width: w, height: h, cellKm: step, corners: c, flip, geoCheckKm,
    unit: '0,01 mm / 5 min', frames: out, motion, source: 'DWD Radar (RV) via Bright Sky',
  };
}

export async function fetchRegionRadar(locs) {
  const center = regionCenter(locs);
  const p = new URLSearchParams({ lat: String(center.lat), lon: String(center.lon), distance: String(center.radiusKm * 1000), format: 'plain' });
  const json = await fetchJson(`${BASE}/radar?${p}`, { timeoutMs: 45000 });
  return processRadar(json, center);
}
