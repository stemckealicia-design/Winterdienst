// Produktivprüfung aller Datenquellen – auf dem Zielserver ausführen:  npm run check-sources [-- --send-test] [-- --all]
// Prüft Erreichbarkeit, Format, geografische Zuordnung, Zeitzonen, Einheiten, Aktualität, fehlende Parameter,
// Modellverfügbarkeit je Ort, Modellunabhängigkeit, Nachrichtenfeeds und Telegram.
// Ergebnis: Konsolentabelle + data/source-check.json (wird im Dashboard unter „Quellen“ angezeigt).
// Jede Quelle wird gekennzeichnet als: live verifiziert | noch nicht verifiziert | nicht verfügbar.
import { writeFileSync, mkdirSync } from 'node:fs';
import { config } from '../src/config.js';
import { fetchModels } from '../src/sources/openmeteo.js';
import { fetchCurrent, fetchHourly, fetchRadar, fetchAlerts } from '../src/sources/brightsky.js';
import { fetchWfsWarnings, fetchRegionWarnings } from '../src/sources/warnings.js';
import { fetchMosmixKmz, mosmixKmlAsSeries } from '../src/sources/mosmixKmz.js';
import { fetchMetNorway } from '../src/sources/metno.js';
import { fetchRegionRadar, regionCenter } from '../src/sources/regionRadar.js';
import { geocode } from '../src/sources/geocode.js';
import { DEFAULT_FEEDS, AUTOBAHN_ROADS, fetchFeed, fetchAutobahn, processItems } from '../src/sources/news.js';
import { MODEL_CATALOG, DEFAULT_MODELS } from '../src/sources/models.js';
import { DEFAULT_LOCATIONS } from '../src/db.js';
import { fetchJson } from '../src/http.js';

const args = new Set(process.argv.slice(2));
const ALL = args.has('--all');
const H = 3600e3;
const locs = DEFAULT_LOCATIONS; // alle Beispielorte (aktive wie inaktive), auch Harz
const results = [];
const V = { ok: 'live verifiziert', no: 'nicht verfügbar', skip: 'noch nicht verifiziert' };

async function check(source, name, fn, { optional = false } = {}) {
  const t = Date.now();
  try {
    const r = await fn();
    const warn = r?.warn || [];
    results.push({ source, name, status: warn.length ? `${V.ok} (mit Hinweisen)` : V.ok, info: r?.info || r, warn, ms: Date.now() - t });
  } catch (e) {
    results.push({ source, name, status: e.skip ? V.skip : V.no, info: e.message.slice(0, 200), warn: [], optional, ms: Date.now() - t });
  }
}
const skip = (msg) => Object.assign(new Error(msg), { skip: true });
const age = (iso) => Math.round((Date.now() - Date.parse(iso)) / 60e3);
const nullShare = (arr, from, to, times) => {
  const idx = times.map((t, i) => [Date.parse(t), i]).filter(([ms]) => ms >= from && ms <= to).map(([, i]) => i);
  if (!idx.length) return 1;
  return idx.filter((i) => arr[i] == null).length / idx.length;
};
const pct = (x) => `${Math.round(x * 100)} %`;
const inRange = (arr, lo, hi) => arr.filter((x) => x != null).every((x) => x >= lo && x <= hi);

const BS = locs.find((l) => l.name === 'Braunschweig');
const now = Date.now();

// ------------------------------------------------------------ Open-Meteo (nur mit Schlüssel bzw. --all)
for (const loc of locs) {
  await check('openmeteo', `Open-Meteo Modelle – ${loc.name}`, async () => {
    if (config.openMeteoMode === 'off' && !ALL) throw skip('kostenloser Betrieb – Open-Meteo abgeschaltet (mit --all trotzdem prüfen; ohne Schlüssel nur nicht-kommerziell zulässig)');
    const { series, elevation } = await fetchModels(loc);
    const warn = []; const parts = [];
    for (const m of DEFAULT_MODELS) {
      const s = series.find((x) => x.model === m);
      if (!s) { warn.push(`${MODEL_CATALOG[m].label}: keine Daten für diesen Ort`); continue; }
      const horizon = { icon_d2: 30, knmi_harmonie_arome_europe: 30, meteofrance_seamless: 36 }[m] || 48;
      const miss = ['temp', 'precip', 'snow', 'surf', 'soil0', 'fzl', 'dew'].map((k) => [k, nullShare(s[k], now, now + horizon * H, s.times)]).filter(([, v]) => v > 0.2);
      if (miss.length) warn.push(`${MODEL_CATALOG[m].label}: fehlend ${miss.map(([k, v]) => `${k} ${pct(v)}`).join(', ')}`);
      if (!inRange(s.temp, -45, 45)) warn.push(`${MODEL_CATALOG[m].label}: Temperatur außerhalb plausibler Werte (Einheit?)`);
      // Zeitzone: Unix-Zeit, volle Stunden, Vergangenheit enthalten
      if (!s.times.every((t) => Date.parse(t) % H === 0)) warn.push(`${MODEL_CATALOG[m].label}: Zeitschritte nicht auf voller Stunde`);
      if (Date.parse(s.times[0]) > now - 20 * H) warn.push(`${MODEL_CATALOG[m].label}: keine Vorgeschichte (past_days)`);
      parts.push(`${MODEL_CATALOG[m].label} bis ${s.validUntil.slice(5, 13)}`);
    }
    const fams = new Set(series.map((s) => s.family));
    return { info: `${parts.join(', ')} | Höhe ${elevation} m | ${fams.size} Familien: ${[...fams].join(', ')}`, warn };
  });
}

// ------------------------------------------------------------ DWD-Warnungen
await check('warnings', 'DWD GeoServer WFS (Gemeinden)', async () => {
  const w = await fetchWfsWarnings(BS);
  const warn = w.filter((x) => x.onset && Number.isNaN(Date.parse(x.onset))).map(() => 'Zeitformat ONSET ungültig');
  return { info: `${w.length} aktive Warnungen${w.length ? `: ${w.map((x) => `${x.event} (${x.area})`).join('; ')}` : ' (Format bei 0 Treffern nur teilweise prüfbar)'}`, warn };
});
await check('warnings', 'Bright Sky Alerts (Ersatz)', async () => {
  const a = await fetchAlerts(BS);
  if (!a.warnCellId) throw new Error('keine Warnzelle zugeordnet');
  return `Warnzelle ${a.warnCellId} „${a.warnCellName}“, ${a.alerts.length} Warnungen`;
});
await check('mapWarnings', 'DWD WFS Warngebiete (Kreise, Karte)', async () => {
  const c = regionCenter(locs.filter((l) => l.active));
  const w = await fetchRegionWarnings(c, c.radiusKm);
  return { info: `${w.length} Warnungen mit Geometrie (${w.reduce((s, x) => s + x.rings.length, 0)} Flächen)`, warn: w.length && !w.some((x) => x.rings.length) ? ['keine Geometrie geliefert'] : [] };
});

// ------------------------------------------------------------ Messung, MOSMIX, Radar
for (const loc of locs) {
  await check('observations', `Stationsmessung – ${loc.name}`, async () => {
    const c = await fetchCurrent(loc);
    const warn = [];
    if (age(c.timestamp) > 90) warn.push(`Messung ${age(c.timestamp)} min alt`);
    if (c.distanceM > 30000) warn.push(`Station ${Math.round(c.distanceM / 1000)} km entfernt`);
    if (c.temp == null) warn.push('keine Temperatur');
    if (!inRange([c.temp], -40, 45)) warn.push('Temperatur unplausibel (Einheit?)');
    return { info: `${c.station} (${Math.round((c.distanceM || 0) / 1000)} km): ${c.temp} °C, ${age(c.timestamp)} min alt`, warn };
  });
}
for (const loc of locs) {
  await check('mosmix', `MOSMIX – ${loc.name}`, async () => {
    const h = await fetchHourly(loc);
    const warn = [];
    if (!h.mosmixStationId) warn.push('Bright Sky liefert keine Stationskennung – KMZ nicht abrufbar');
    let info = `Bright Sky: ${h.mosmix.length} h (${h.mosmixStation}, ID ${h.mosmixStationId})`;
    if (h.mosmixStationId) {
      const k = await fetchMosmixKmz(h.mosmixStationId);
      const s = mosmixKmlAsSeries(k);
      const missing = ['TTT', 'Td', 'RR1c', 'RRS1c', 'wwF', 'wwS', 'T5cm', 'TG', 'R101'].filter((e) => !k.data[e]);
      if (missing.length) warn.push(`fehlende Elemente: ${missing.join(', ')}`);
      if (age(k.issued) > 12 * 60) warn.push(`Lauf ${Math.round(age(k.issued) / 60)} h alt`);
      if (!inRange(s.temp, -45, 45)) warn.push('Temperatur nach K→°C unplausibel');
      if (Date.parse(k.times[0]) > now + 6 * H) warn.push('erster Zeitschritt zu weit in der Zukunft (Zeitzone?)');
      info += ` | KMZ: Station ${k.stationName} (${k.lat}, ${k.lon}), Lauf ${k.issued}, ${k.times.length} Schritte`;
    }
    return { info, warn };
  });
}
await check('radar', 'Radar am Ort (Nowcast)', async () => {
  const r = await fetchRadar(BS);
  const last = r.frames.at(-1).time; const first = r.frames[0].time;
  const warn = [];
  if (Date.parse(last) < now + 60 * 60e3) warn.push('weniger als 60 min Vorhersage');
  return { info: `${r.frames.length} Bilder ${first.slice(11, 16)}–${last.slice(11, 16)} UTC, Punkt im Gitter ${r.frames.some((f) => f.atPointMm5 !== null) ? 'gefunden' : 'NICHT gefunden'}`, warn: r.frames.some((f) => f.atPointMm5 !== null) ? warn : [...warn, 'latlon_position fehlt'] };
});
await check('regionRadar', 'Radarbild Region (Karte, Geo-Zuordnung)', async () => {
  const r = await fetchRegionRadar(locs.filter((l) => l.active));
  const warn = [];
  if (r.geoCheckKm == null) warn.push('Geo-Zuordnung nicht prüfbar (latlon_position fehlt)');
  else if (r.geoCheckKm > 3) warn.push(`Geo-Zuordnung ungenau: ${r.geoCheckKm} km Abweichung`);
  return { info: `${r.frames.length} Bilder ${r.width}×${r.height} (${r.cellKm} km), Abweichung Mittelpunkt ${r.geoCheckKm} km${r.flip ? ', Gitter gespiegelt' : ''}, Zugrichtung ${r.motion ? `${r.motion.towardsDeg}° ${r.motion.speedKmh} km/h` : '–'}`, warn };
});

// ------------------------------------------------------------ MET Norway
for (const loc of [BS, locs.find((l) => /Harz/.test(l.name))]) {
  await check('metno', `MET Norway – ${loc.name}`, async () => {
    if (!config.metNorway) throw skip('abgeschaltet (ENABLE_MET_NORWAY=0)');
    const s = await fetchMetNorway(loc);
    const warn = [];
    if (!/@|https?:\/\//.test(config.userAgent)) warn.push('User-Agent ohne Kontaktangabe – MET Norway verlangt App-Name + Kontakt (HTTP_USER_AGENT setzen)');
    if (age(s.updatedAt) > 6 * 60) warn.push(`Prognose ${Math.round(age(s.updatedAt) / 60)} h alt`);
    if (nullShare(s.dew, now, now + 48 * H, s.times) > 0.2) warn.push('Taupunkt fehlt');
    return { info: `${s.times.length} stündliche Schritte bis ${s.validUntil.slice(5, 13)}, aktualisiert ${s.updatedAt}`, warn };
  });
}

// ------------------------------------------------------------ Ortssuche
await check('geocode', 'Ortssuche (Name / PLZ)', async () => {
  const a = await geocode('Wolfenbüttel'); const b = await geocode('38100');
  if (!a.length) throw new Error('Name nicht gefunden');
  const ok = Math.abs(a[0].lat - 52.16) < 0.1 && Math.abs(a[0].lon - 10.53) < 0.1;
  return { info: `Wolfenbüttel → ${a[0].lat.toFixed(3)}, ${a[0].lon.toFixed(3)}; 38100 → ${b[0] ? `${b[0].name}` : 'kein Treffer'} (${config.openMeteoMode === 'off' ? 'Nominatim' : 'Open-Meteo'})`, warn: ok ? (b.length ? [] : ['PLZ-Suche ohne Treffer']) : ['Koordinaten weichen ab'] };
});

// ------------------------------------------------------------ Nachrichten
for (const f of DEFAULT_FEEDS) {
  await check('news', `Feed: ${f.name}`, async () => {
    const items = await fetchFeed(f);
    const rel = processItems(items);
    const warn = [];
    if (!items.length) warn.push('leer');
    if (items.some((i) => i.publishedAt && Number.isNaN(Date.parse(i.publishedAt)))) warn.push('Datumsformat');
    return { info: `${items.length} Einträge, ${rel.length} winterrelevant, neuester ${items.map((i) => i.publishedAt).filter(Boolean).sort().at(-1) || '–'}`, warn };
  }, { optional: true });
}
for (const r of AUTOBAHN_ROADS) await check('news', `Autobahn ${r} (Warnmeldungen)`, async () => `${(await fetchAutobahn(r)).length} Meldungen`, { optional: true });

// ------------------------------------------------------------ Telegram
await check('telegram', 'Telegram Bot', async () => {
  if (!config.telegramToken) throw skip('TELEGRAM_BOT_TOKEN nicht gesetzt');
  const me = await fetchJson(`https://api.telegram.org/bot${config.telegramToken}/getMe`, { retries: 0 });
  if (!me.ok) throw new Error('getMe fehlgeschlagen');
  let info = `Bot @${me.result.username}, ${config.telegramChatIds.length} Empfänger konfiguriert`;
  if (args.has('--send-test')) {
    const { sendTest } = await import('../src/notify/notifier.js');
    const db = await import('../src/db.js'); db.openDb();
    info += ` | Testnachricht: ${await sendTest()}`;
  } else info += ' (Zustellung mit --send-test prüfen)';
  return info;
});

// ------------------------------------------------------------ Unabhängigkeit (Zusammenfassung)
const famInfo = config.openMeteoMode === 'off'
  ? `kostenloser Betrieb: MOSMIX (DWD-Statistik aus ICON+IFS)${config.metNorway ? ' + MET Norway (ECMWF IFS)' : ''} → höchstens 1 unabhängige Familie; Prognosesicherheit wird als „niedrig“ ausgewiesen`
  : `Open-Meteo: Familien ${[...new Set(DEFAULT_MODELS.map((m) => MODEL_CATALOG[m].family))].join(', ')} (HARMONIE zählt zu ECMWF, MOSMIX/MET Norway sind abhängig)`;

// ------------------------------------------------------------ Ausgabe
console.table(results.map((r) => ({ Quelle: r.name, Status: r.status, Info: String(r.info).slice(0, 110), Hinweise: r.warn.join('; ').slice(0, 90), ms: r.ms })));
console.log(`\nModellunabhängigkeit: ${famInfo}`);
console.log('Server-Neustart und Quellenausfall: automatisiert geprüft in test/free.test.js und test/e2e.test.js (npm test).');
const bySource = {};
for (const r of results) {
  const s = bySource[r.source] ||= { status: V.skip, checks: [] };
  s.checks.push({ name: r.name, status: r.status, info: r.info, warn: r.warn });
}
for (const s of Object.values(bySource)) {
  const st = s.checks.map((c) => c.status);
  s.status = st.some((x) => x.startsWith(V.ok)) ? (st.some((x) => x === V.no) ? `${V.ok} (teilweise)` : V.ok) : st.every((x) => x === V.skip) ? V.skip : V.no;
}
mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../data/source-check.json', import.meta.url), JSON.stringify({ checkedAt: new Date().toISOString(), mode: config.openMeteoMode, independence: famInfo, sources: bySource }, null, 2));
console.log('\nErgebnis gespeichert in data/source-check.json');
const critical = results.filter((r) => ['warnings', 'observations', config.openMeteoMode === 'off' ? 'mosmix' : 'openmeteo'].includes(r.source) && r.status === V.no);
process.exit(critical.length ? 1 : 0);
