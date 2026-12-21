// Sonnenauf-/-untergang nach dem NOAA-Algorithmus (Genauigkeit ca. ±1 min). Rückgabe in UTC-ISO.
const rad = Math.PI / 180;
export function sunTimes(dateMs, lat, lon) {
  const d = new Date(dateMs);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const n = Math.floor((day - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5);
  const g = (2 * Math.PI / 365) * (n - 1);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosH = (Math.cos(90.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  if (cosH > 1 || cosH < -1) return null;
  const ha = Math.acos(cosH) / rad;
  const rise = 720 - 4 * (lon + ha) - eqt;
  const set = 720 - 4 * (lon - ha) - eqt;
  return { sunrise: new Date(day + rise * 60e3).toISOString(), sunset: new Date(day + set * 60e3).toISOString() };
}
export function sunSeries(fromMs, days, lat, lon) {
  const out = [];
  for (let i = -1; i <= days; i++) { const t = sunTimes(fromMs + i * 864e5, lat, lon); if (t) out.push(t); }
  return out;
}
