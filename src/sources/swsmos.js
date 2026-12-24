// DWD SWSMOS – Straßenwetter-Prognosen für die Straßenwetterstationen (DWD Open Data, CC BY 4.0).
// Stufe 1 (diese Datei): Abdeckungsprüfung. Ermittelt aus dem Stationskatalog die Straßenwetterstationen
// in der Nähe jedes Einsatzgebiets und prüft im neuesten Prognoselauf, ob für diese Stationen Werte vorliegen.
// Zusätzlich werden kurze Formatproben (Kopfzeilen, einzelne Datenzeilen der nahen Stationen) gespeichert,
// damit die Auswertung von Fahrbahntemperatur und Fahrbahnzustand exakt auf das echte Dateiformat
// abgestimmt werden kann. Es werden noch KEINE Prognosewerte in die Bewertung übernommen.
import { spawn, execFileSync } from 'node:child_process';
import { fetchWithRetry, fetchText } from '../http.js';
import { distM } from './brightsky.js';

export const SWSMOS_BASE = 'https://opendata.dwd.de/weather/local_forecasts/swsmos/';
const RADIUS_KM = 30;

const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
// „24-Dec-2026 10:05“ (UTC, wie auf opendata.dwd.de) → ISO
export function indexDate(s) {
  const m = String(s || '').match(/^(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2})$/);
  return m && MON[m[2]] !== undefined ? new Date(Date.UTC(+m[3], MON[m[2]], +m[1], +m[4], +m[5])).toISOString() : null;
}

// Verzeichnisliste (Apache-Index) → Einträge mit Name, Datum, Größe
export function parseIndex(html, base) {
  const out = [];
  const re = /<a href="([^"?#]+)">[^<]*<\/a>\s*([0-9]{2}-[A-Za-z]{3}-[0-9]{4} [0-9]{2}:[0-9]{2})?\s*([0-9-]+)?/g;
  let m;
  while ((m = re.exec(html))) {
    const href = m[1];
    if (href.startsWith('/') || href.startsWith('..') || /^[a-z]+:/i.test(href)) continue;
    out.push({ name: decodeURIComponent(href.replace(/\/$/, '')), url: new URL(href, base).href, dir: href.endsWith('/'), date: indexDate(m[2]), size: m[3] && m[3] !== '-' ? Number(m[3]) : null });
  }
  return out;
}

async function listFiles(base, depth = 2) {
  const entries = parseIndex(await fetchText(base, { timeoutMs: 30000 }), base);
  const files = entries.filter((e) => !e.dir);
  if (depth > 0) for (const d of entries.filter((e) => e.dir).slice(0, 12)) {
    try { files.push(...(await listFiles(d.url, depth - 1)).map((f) => ({ ...f, name: `${d.name}/${f.name}` }))); } catch { /* Unterordner nicht lesbar */ }
  }
  return files;
}

// Entpacker: bzip2, sonst bunzip2 aus BusyBox (Alpine)
const BZIP = (() => { for (const c of [['bzip2', '-dc'], ['bunzip2', '-c']]) { try { execFileSync(c[0], ['--help'], { stdio: 'ignore' }); return c; } catch (e) { if (e.code !== 'ENOENT') return c; } } return ['bzip2', '-dc']; })();

// Textzeilen einer (ggf. bzip2-komprimierten) Datei streamen; onLine(line) → false bricht ab
export async function streamLines(url, onLine, { timeoutMs = 240000, maxBytes = 400e6 } = {}) {
  const res = await fetchWithRetry(url, { timeoutMs: 60000 });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const bz = /\.bz2$/i.test(new URL(url).pathname);
  let proc = null; let stopped = false; let buf = Buffer.alloc(0); let bytes = 0;
  // Zeilen als UTF-8 lesen, bei ungültigen Bytes als Latin-1 (DWD-Dateien nutzen teils ältere Kodierungen)
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const decode = (b) => { try { return utf8.decode(b); } catch { return b.toString('latin1'); } };
  const handle = (chunk) => {
    if (stopped) return;
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    let i;
    while ((i = buf.indexOf(10)) >= 0) {
      const line = decode(buf.subarray(0, i)).replace(/\r$/, ''); buf = buf.subarray(i + 1);
      if (onLine(line) === false) { stopped = true; break; }
    }
  };
  try {
    if (bz) {
      proc = spawn(BZIP[0], BZIP.slice(1), { stdio: ['pipe', 'pipe', 'ignore'] });
      const done = new Promise((resolve) => { proc.stdout.on('end', resolve); proc.on('error', resolve); proc.on('close', resolve); });
      proc.stdout.on('data', (c) => { handle(c); if (stopped) proc.kill(); });
      proc.stdin.on('error', () => {});
      for await (const c of res.body) {
        if (stopped || ctrl.signal.aborted) break;
        bytes += c.length; if (bytes > maxBytes) throw new Error('Datei zu groß');
        if (!proc.stdin.write(c)) await new Promise((r) => proc.stdin.once('drain', r));
      }
      proc.stdin.end();
      await done;
    } else {
      for await (const c of res.body) {
        if (stopped || ctrl.signal.aborted) break;
        bytes += c.length; if (bytes > maxBytes) throw new Error('Datei zu groß');
        handle(Buffer.from(c));
      }
    }
    if (!stopped && buf.length) onLine(decode(buf));
    if (ctrl.signal.aborted) throw new Error('Zeitüberschreitung beim Lesen');
    return { bytes, complete: !stopped };
  } finally {
    clearTimeout(timer);
    if (proc && proc.exitCode === null) proc.kill();
    try { await res.body?.cancel(); } catch { /* bereits gelesen */ }
  }
}

export const splitRow = (line, sep) => line.split(sep).map((x) => x.trim().replace(/^"|"$/g, ''));
export const detectSep = (line) => [';', ',', '\t', '|'].map((s) => [s, line.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];

// Koordinate lesen: Dezimalgrad („52.27“, „52,27“) oder Grad°Minuten („52°16'“ / „52 16“)
export function coord(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  const dm = s.match(/^(-?\d{1,3})[°\s:]+(\d{1,2}(?:[.,]\d+)?)['′]?$/);
  if (dm) return Number(dm[1]) + Math.sign(Number(dm[1]) || 1) * Number(dm[2].replace(',', '.')) / 60;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// Stationskatalog: Spalten anhand der Überschriften erkennen (Format des DWD nicht vorausgesetzt)
export function parseCatalogue(lines) {
  const rows = lines.filter((l) => l.trim());
  if (rows.length < 2) throw new Error('Katalog leer');
  const sep = detectSep(rows[0]);
  const head = splitRow(rows[0], sep).map((h) => h.toLowerCase());
  const find = (re, not) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
  const col = {
    id: find(/(^id$|kennung|stations?_?(id|nr|kennung)|^sws|^nr$|^station$)/),
    name: find(/name|bezeichnung|ort/),
    lat: find(/(lat|breite|^geo_?b|^br)/),
    lon: find(/(lon|länge|laenge|lng|^geo_?l|^la$)/, /lang_?name/),
    height: find(/(höhe|hoehe|height|elev|alt)/),
  };
  if (col.lat < 0 || col.lon < 0) throw new Error(`Koordinatenspalten nicht erkannt: ${head.join(sep)}`);
  const stations = rows.slice(1).map((l) => {
    const c = splitRow(l, sep);
    return { id: col.id >= 0 ? c[col.id] : c[0], name: col.name >= 0 ? c[col.name] : null, lat: coord(c[col.lat]), lon: coord(c[col.lon]), height: col.height >= 0 ? coord(c[col.height]) : null, raw: c.slice(0, 10) };
  }).filter((s) => s.lat !== null && s.lon !== null && Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180);
  return { sep, header: head, columns: col, stations };
}

export function nearbyStations(stations, loc, radiusKm = RADIUS_KM, limit = 6) {
  return stations.map((s) => ({ ...s, distanceM: Math.round(distM(loc, s)) }))
    .filter((s) => s.distanceM <= radiusKm * 1000).sort((a, b) => a.distanceM - b.distanceM).slice(0, limit);
}

// Abdeckungsprüfung + Formatprobe
export async function checkCoverage(locations) {
  const files = await listFiles(SWSMOS_BASE);
  if (!files.length) throw new Error('SWSMOS: Verzeichnis leer');
  const catFile = files.find((f) => /katalog|catalog/i.test(f.name));
  if (!catFile) throw new Error(`SWSMOS: Stationskatalog nicht gefunden (Dateien: ${files.slice(0, 8).map((f) => f.name).join(', ')})`);
  const catLines = [];
  await streamLines(catFile.url, (l) => { catLines.push(l); return catLines.length < 20000; });
  const cat = parseCatalogue(catLines);

  const runs = files.filter((f) => f !== catFile && /\.(csv|txt)(\.bz2)?$/i.test(f.name)).sort((a, b) => (a.name < b.name ? -1 : 1));
  const latest = runs.at(-1) || null;
  const perLoc = locations.map((l) => ({ id: l.id, name: l.name, active: l.active, stations: nearbyStations(cat.stations, l) }));
  const wanted = new Map(); // Stationskennung → Zähler/Proben
  for (const p of perLoc) for (const s of p.stations) wanted.set(String(s.id), { rows: 0, samples: [] });

  const probe = { file: latest?.name || null, fileDate: latest?.date || null, fileSize: latest?.size || null, head: [], lines: 0, bytes: null, complete: false, error: null };
  if (latest) {
    try {
      let sep = null;
      const r = await streamLines(latest.url, (line) => {
        probe.lines++;
        if (probe.head.length < 4) probe.head.push(line.slice(0, 1500));
        if (!sep && line.trim()) sep = detectSep(line);
        if (!sep) return true;
        const cells = line.split(sep);
        for (let i = 0; i < Math.min(cells.length, 4); i++) {
          const w = wanted.get(cells[i].trim().replace(/^"|"$/g, ''));
          if (w) { w.rows++; if (w.samples.length < 3) w.samples.push(line.slice(0, 1500)); break; }
        }
        return true;
      });
      probe.bytes = r.bytes; probe.complete = r.complete;
    } catch (e) { probe.error = e.message; }
  }
  for (const p of perLoc) for (const s of p.stations) {
    const w = wanted.get(String(s.id));
    s.forecastRows = probe.complete || probe.lines ? w.rows : null;
    s.samples = w.samples;
    delete s.raw;
  }
  return {
    checkedAt: new Date().toISOString(), radiusKm: RADIUS_KM,
    catalogue: { file: catFile.name, stations: cat.stations.length, header: cat.header, columns: cat.columns, sample: catLines.slice(0, 3).map((l) => l.slice(0, 500)) },
    files: files.slice(-12).map(({ name, date, size }) => ({ name, date, size })), fileCount: files.length,
    probe, locations: perLoc,
  };
}
