// DEMO-MODUS: startet das Dashboard mit SIMULIERTEN Daten (ohne Internetzugriff).
// Nur zur Vorführung, Entwicklung und für Screenshots. Das Dashboard zeigt dauerhaft „DEMO – simulierte Daten“.
//
//   npm run demo                                 → Szenario „snow“ (angekündigter Schneefall)
//   DEMO_SCENARIO=calm|snow|ice|night|outage npm run demo
//   DEMO_FREE=1 …                                → kostenloser Basisbetrieb (ohne Open-Meteo)
//
// Szenarien (alle frei erfunden, keine echten Messwerte):
//   calm   – unauffällige Wetterlage, mild und trocken
//   snow   – Schneefall für die kommende Nacht angekündigt, Niederschlagsband nähert sich von Westen
//   ice    – akute Glättegefahr: gefrierender Regen über der Region, amtliche Unwetterwarnung Glatteis
//   night  – nächtliche Warnung (Ortszeit ca. 02:40): Reif und überfrierende Nässe, klarer Himmel
//   outage – Ausfall der Wettermodelle und Stationsmessung, letzte Prognose wird weitergeführt
process.env.DEMO_MODE = '1';
process.env.DISABLE_SCHEDULER = '1';
process.env.DB_PATH = process.env.DB_PATH || ':memory:';
process.env.ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'demo-admin-token-123456';
const FREE = process.env.DEMO_FREE === '1';
if (!FREE) process.env.OPEN_METEO_API_KEY = 'demo-key-ohne-wirkung';
else delete process.env.OPEN_METEO_API_KEY;
const SC = process.env.DEMO_SCENARIO || 'snow';
if (!['calm', 'snow', 'ice', 'night', 'outage'].includes(SC)) throw new Error(`Unbekanntes Szenario ${SC}`);

// --- Simulierte Uhrzeit (nur für das Nacht-Szenario): Date im ganzen Prozess verschieben ---
const RealDate = Date;
if (SC === 'night') {
  // nächste 02:40 Ortszeit (Winter: UTC+1 → 01:40 UTC)
  const t = new RealDate(); t.setUTCHours(1, 40, 0, 0); if (t.getTime() < RealDate.now()) t.setUTCDate(t.getUTCDate() + 1);
  const offset = t.getTime() - RealDate.now();
  globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset); }
    static now() { return RealDate.now() + offset; }
  };
  process.env.DEMO_NOW = new RealDate(Date.now()).toISOString();
}

const now = Date.now();
const H = 3600e3;
const h0 = Math.floor(now / H) * H;
const iso = (ms) => new Date(ms).toISOString();
const { makeZip, mosmixKml } = await import('../test/helpers.js');

// ------------------------------------------------------------------ Szenario-Modell
// Ortsabhängigkeit: Harz kälter, Norden minimal milder
const locAdj = (lat, lon) => ({ dT: lat < 52 ? -2.6 : (lat - 52.25) * 1.2, snowF: lat < 52 ? 1.8 : 1 });
const SHIFT = { icon_d2: 0, icon_eu: 0, knmi_harmonie_arome_europe: 1, ecmwf_ifs025: 1, gfs_seamless: 3, meteofrance_seamless: -1, ukmo_seamless: 2, mosmix: 0, met_norway: 1 };
const AMP = { gfs_seamless: 0.5, ukmo_seamless: 0.7, meteofrance_seamless: 1.2 };

function hourValues(m, h, lat, lon, run = 2) {
  const { dT, snowF } = locAdj(lat, lon);
  const sh = SHIFT[m] || 0; const amp = AMP[m] ?? 1;
  const local = (new Date(now + h * H).getUTCHours() + 1) % 24;
  const diurnal = Math.cos(((local - 14) / 24) * 2 * Math.PI); // Max 14 Uhr
  const v = { temp: 0, dew: 0, rain: 0, snow: 0, code: 3, prob: 5, fzl: 900, cloud: 80, surfOff: -0.6 };
  if (SC === 'calm') {
    Object.assign(v, { temp: 6 + 2.5 * diurnal + dT + sh * 0.1, cloud: 55, code: 2, fzl: 1700 });
    v.dew = v.temp - 3.5;
    if (h > 70 && h < 78) { v.rain = 0.3 * amp; v.code = 61; v.prob = 60; }
  } else if (SC === 'snow' || SC === 'outage') {
    const start = (run === 1 ? 20 : 13) + sh; const len = 9;
    Object.assign(v, { temp: 1.8 + 1.6 * diurnal + dT - Math.max(0, h - 6) * 0.08 + sh * 0.12, fzl: 650 - Math.max(0, h) * 12 });
    if (h >= start && h < start + len) { v.snow = (run === 1 ? 0.35 : 0.6) * amp * snowF; v.temp = Math.min(v.temp, -0.6 + dT * 0.3); v.code = 73; v.prob = 85; v.fzl = 120; }
    v.dew = v.temp - 1.2;
  } else if (SC === 'ice') {
    Object.assign(v, { temp: -0.9 + 0.5 * diurnal + dT * 0.5 + sh * 0.05, fzl: 1400, code: 3 });
    if (h >= -2 && h < 5 + sh) { v.rain = 0.8 * amp; v.code = 67; v.prob = 95; }
    if (h >= 5 + sh) v.temp += Math.min(4, (h - 5 - sh) * 0.35);
    v.dew = v.temp - 0.4; v.surfOff = -0.9;
  } else if (SC === 'night') {
    Object.assign(v, { temp: -1.6 + 2.5 * diurnal + dT, cloud: 10, code: 0, fzl: 800 });
    if (h >= -9 && h < -5) { v.rain = 0.5; v.code = 61; v.temp = 2.2; v.cloud = 90; }
    v.dew = v.temp - 0.6; v.surfOff = -1.4;
  }
  v.precip = v.rain + v.snow / 0.7;
  v.surf = v.temp + v.surfOff;
  v.temp = Math.round(v.temp * 10) / 10; v.dew = Math.round(v.dew * 10) / 10; v.surf = Math.round(v.surf * 10) / 10;
  return v;
}

let failModels = false; let failObs = false; let run = 2;
function openMeteo(url) {
  const lat = Number(url.searchParams.get('latitude')); const lon = Number(url.searchParams.get('longitude'));
  const models = url.searchParams.get('models').split(',');
  const time = Array.from({ length: 24 * 8 }, (_, i) => h0 / 1000 + (i - 24) * 3600);
  const hourly = { time };
  for (const m of models) {
    const lim = m === 'icon_d2' ? 72 : m === 'knmi_harmonie_arome_europe' ? 84 : m === 'meteofrance_seamless' ? 120 : 24 * 8;
    const v = time.map((_, i) => (i < lim ? hourValues(m, i - 24, lat, lon, run) : null));
    const put = (k, f) => { hourly[`${k}_${m}`] = v.map((x) => (x ? f(x) : null)); };
    put('temperature_2m', (x) => x.temp); put('dew_point_2m', (x) => x.dew); put('relative_humidity_2m', () => 90);
    put('rain', (x) => x.rain); put('showers', () => 0); put('snowfall', (x) => x.snow); put('precipitation', (x) => x.precip);
    put('weather_code', (x) => x.code); put('precipitation_probability', (x) => x.prob); put('cloud_cover', (x) => x.cloud);
    put('wind_speed_10m', () => 9); put('freezing_level_height', (x) => (m.startsWith('icon') || m.startsWith('ecmwf') || m.startsWith('gfs') ? x.fzl : null));
    put(m.startsWith('ecmwf') || m.startsWith('ukmo') ? 'surface_temperature' : 'soil_temperature_0cm', (x) => x.surf);
  }
  return { elevation: lat < 52 ? 260 : 75, hourly };
}

function mosmixFor(lat, lon) {
  const times = Array.from({ length: 120 }, (_, i) => iso(h0 + (i + 1) * H));
  const v = times.map((_, i) => hourValues('mosmix', i + 1, lat, lon, run));
  const K = (x) => Math.round((x + 273.15) * 100) / 100;
  return mosmixKml(times, {
    TTT: v.map((x) => K(x.temp)), Td: v.map((x) => K(x.dew)), T5cm: v.map((x) => K(x.surf)), TG: v.map((x) => K(x.surf - 0.5)),
    RR1c: v.map((x) => Math.round(x.precip * 100) / 100), RRS1c: v.map((x) => Math.round((x.snow / 0.7) * 100) / 100),
    wwF: v.map((x) => (x.code === 67 ? 75 : 0)), wwS: v.map((x) => (x.snow > 0 ? 90 : 0)), R101: v.map((x) => x.prob), FF: v.map(() => 3), N: v.map((x) => x.cloud),
  }, { id: stationId(lat), name: stationName(lat), lon, lat, alt: 80 });
}
const stationId = (lat) => (lat < 52 ? '10454' : lat > 52.4 ? '10343' : '10348');
const stationName = (lat) => (lat < 52 ? 'BRAUNLAGE (DEMO)' : lat > 52.4 ? 'WOLFSBURG (DEMO)' : 'BRAUNSCHWEIG (DEMO)');

function metno(url) {
  const lat = Number(url.searchParams.get('lat')); const lon = Number(url.searchParams.get('lon'));
  return { properties: { meta: { updated_at: iso(now - 40 * 60e3) }, timeseries: Array.from({ length: 60 }, (_, i) => {
    const x = hourValues('met_norway', i + 1, lat, lon, run);
    return { time: iso(h0 + (i + 1) * H), data: { instant: { details: { air_temperature: x.temp, dew_point_temperature: x.dew, relative_humidity: 90, wind_speed: 2.5, cloud_area_fraction: x.cloud } },
      next_1_hours: { summary: { symbol_code: x.snow > 0 ? 'snow' : x.rain > 0 ? 'rain' : x.cloud > 50 ? 'cloudy' : 'clearsky_night' }, details: { precipitation_amount: Math.round(x.precip * 10) / 10 } } } };
  }) } };
}

// --- Radarfeld: Niederschlagsband, das mit dem Wind zieht (Einheit 0,01 mm / 5 min) ---
const KM = 111.32;
const RC = { lat: 52.2, lon: 10.45 }; // Bezugspunkt des simulierten Wetterfelds
function radarField(xkm, ykm, tMin) {
  if (SC === 'calm' || SC === 'night') return 0;
  const vx = SC === 'ice' ? 32 : 38; const vy = SC === 'ice' ? 14 : 6; // km/h nach Ost/Nord
  const t = tMin / 60;
  const x0 = SC === 'ice' ? -10 : -150; const y0 = SC === 'ice' ? -5 : 0;
  // gedrehtes Band (Front) + Zellen
  const fx = xkm - (x0 + vx * t); const fy = ykm - (y0 + vy * t);
  const u = fx * 0.85 + fy * 0.53; const w = -fx * 0.53 + fy * 0.85;
  const band = Math.exp(-((u / (SC === 'ice' ? 26 : 18)) ** 2)) * Math.exp(-((w / 95) ** 2));
  const cells = 0.6 + 0.4 * Math.sin(xkm / 7 + t * 1.3) * Math.cos(ykm / 9 - t);
  const val = band * cells * (SC === 'ice' ? 9 : 6);
  return val < 0.6 ? 0 : Math.round(val);
}
function radar(url) {
  const lat = Number(url.searchParams.get('lat')); const lon = Number(url.searchParams.get('lon'));
  const r = Math.round(Number(url.searchParams.get('distance') || 200000) / 1000);
  const n = 2 * r; const kmLon = KM * Math.cos((lat * Math.PI) / 180);
  const dLat = r / KM; const dLon = r / kmLon;
  const frames = Array.from({ length: 25 }, (_, k) => {
    const tMin = (Math.floor(now / 300e3) * 300e3 - now) / 60e3 + (k - 8) * 5; // 40 min zurück … 80 min voraus
    const grid = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => {
      const plat = lat + dLat - (y + 0.5) * (2 * dLat / n); const plon = lon - dLon + (x + 0.5) * (2 * dLon / n);
      return radarField((plon - RC.lon) * kmLon, (plat - RC.lat) * KM, tMin);
    }));
    return { timestamp: iso(now + tMin * 60e3), source: 'DEMO-RV', precipitation_5: grid };
  });
  return { radar: frames, geometry: { type: 'Polygon', coordinates: [[[lon - dLon, lat + dLat], [lon + dLon, lat + dLat], [lon + dLon, lat - dLat], [lon - dLon, lat - dLat]]] }, bbox: [0, 0, n, n], latlon_position: { x: n / 2 - 0.5, y: n / 2 - 0.5 } };
}

// --- Amtliche Warnungen (Gemeinde- und Kreisebene, mit vereinfachter Fläche) ---
function warningFeatures(regional) {
  const W = {
    calm: [],
    snow: [{ id: 'DEMO-S1', event: 'LEICHTER SCHNEEFALL', sev: 'Minor', on: 12, ex: 24, head: 'DEMO: Amtliche WARNUNG vor LEICHTEM SCHNEEFALL', desc: 'DEMO – simulierte Warnung: Es tritt leichter Schneefall mit Mengen zwischen 2 cm und 5 cm auf. Verbreitet wird es glatt.', area: 'Stadt Braunschweig', poly: [[10.36, 52.36], [10.66, 52.36], [10.66, 52.19], [10.36, 52.19]] },
      { id: 'DEMO-S2', event: 'SCHNEEFALL', sev: 'Moderate', on: 10, ex: 26, head: 'DEMO: Amtliche WARNUNG vor SCHNEEFALL', desc: 'DEMO – simulierte Warnung: Schneefall mit 5 bis 10 cm.', area: 'Kreis Goslar', poly: [[10.2, 52.02], [10.65, 52.02], [10.65, 51.78], [10.2, 51.78]] }],
    outage: [{ id: 'DEMO-S1', event: 'LEICHTER SCHNEEFALL', sev: 'Minor', on: 12, ex: 24, head: 'DEMO: Amtliche WARNUNG vor LEICHTEM SCHNEEFALL', desc: 'DEMO – simulierte Warnung.', area: 'Stadt Braunschweig', poly: [[10.36, 52.36], [10.66, 52.36], [10.66, 52.19], [10.36, 52.19]] }],
    ice: [{ id: 'DEMO-I1', event: 'GLATTEIS', sev: 'Severe', on: -1, ex: 7, head: 'DEMO: Amtliche UNWETTERWARNUNG vor GLATTEIS', desc: 'DEMO – simulierte Warnung: Gefrierender Regen führt verbreitet zu Glatteis.', inst: 'DEMO: Verzichten Sie auf nicht notwendige Fahrten.', area: 'Stadt Braunschweig', poly: [[10.0, 52.45], [10.9, 52.45], [10.9, 52.0], [10.0, 52.0]] }],
    night: [{ id: 'DEMO-N1', event: 'GLÄTTE', sev: 'Minor', on: -4, ex: 7, head: 'DEMO: Amtliche WARNUNG vor GLÄTTE', desc: 'DEMO – simulierte Warnung: Glätte durch überfrierende Nässe und Reif.', area: 'Stadt Braunschweig', poly: [[10.15, 52.42], [10.8, 52.42], [10.8, 52.05], [10.15, 52.05]] }],
  }[SC];
  return { type: 'FeatureCollection', features: W.filter((w) => regional || true).map((w) => ({
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...w.poly, w.poly[0]]] },
    properties: { IDENTIFIER: w.id, EVENT: w.event, SEVERITY: w.sev, ONSET: iso(h0 + w.on * H), EXPIRES: iso(h0 + w.ex * H), HEADLINE: w.head, DESCRIPTION: w.desc, INSTRUCTION: w.inst || null, AREADESC: w.area, STATUS: 'Actual' },
  })) };
}
const pointInBox = (f, lat, lon) => { const p = f.geometry.coordinates[0]; const la = p.map((x) => x[1]); const lo = p.map((x) => x[0]); return lat >= Math.min(...la) && lat <= Math.max(...la) && lon >= Math.min(...lo) && lon <= Math.max(...lo); };

function currentWeather(url) {
  const lat = Number(url.searchParams.get('lat')); const lon = Number(url.searchParams.get('lon'));
  const x = hourValues('icon_d2', 0, lat, lon, run);
  const cond = { calm: 'dry', snow: 'dry', outage: 'dry', ice: 'rain', night: 'dry' }[SC];
  const t = SC === 'ice' ? Math.min(x.temp, -0.8) : x.temp;
  return { weather: { timestamp: iso(now - 12 * 60e3), source_id: 1, temperature: t, dew_point: x.dew, relative_humidity: 92, precipitation_60: SC === 'ice' ? 0.7 : 0, precipitation_10: SC === 'ice' ? 0.1 : 0, condition: cond, visibility: SC === 'night' ? 4000 : 12000, wind_speed_10: 9 },
    sources: [{ id: 1, station_name: lat < 52 ? 'Braunlage (DEMO)' : 'Braunschweig-Völkenrode (DEMO)', distance: 6000, observation_type: 'synop' }] };
}
function weather(url) {
  const lat = Number(url.searchParams.get('lat')); const lon = Number(url.searchParams.get('lon'));
  const obs = Array.from({ length: 24 }, (_, i) => { const x = hourValues('icon_d2', i - 24, lat, lon, run); return { timestamp: iso(h0 + (i - 24) * H), source_id: 2, temperature: x.temp, dew_point: x.dew, precipitation: x.precip, condition: x.rain ? 'rain' : x.snow ? 'snow' : 'dry' }; });
  const fc = Array.from({ length: 48 }, (_, i) => { const x = hourValues('mosmix', i + 1, lat, lon, run); return { timestamp: iso(h0 + (i + 1) * H), source_id: 9, temperature: x.temp, dew_point: x.dew, precipitation: x.precip, condition: x.snow ? 'snow' : x.rain ? 'rain' : 'dry' }; });
  return { weather: [...obs, ...fc], sources: [{ id: 2, station_name: 'DEMO-Station', observation_type: 'historical' }, { id: 9, station_name: stationName(lat), observation_type: 'forecast', wmo_station_id: stationId(lat) }] };
}

const NEWS = {
  calm: [],
  snow: [['DEMO: Winterdienst Braunschweig bereitet sich auf ersten Schnee in der Nacht vor', 'Demo-Zeitung', 3], ['DEMO: DWD kündigt Schneefall für Südniedersachsen und den Harz an', 'Demo-Rundfunk', 6], ['DEMO: Streusalzlager in Wolfenbüttel gut gefüllt', 'Demo-Lokalnachrichten', 20]],
  outage: [['DEMO: DWD kündigt Schneefall für Südniedersachsen und den Harz an', 'Demo-Rundfunk', 6]],
  ice: [['DEMO: Glatteis – zahlreiche Unfälle auf der A2 bei Braunschweig', 'Demo-Polizei', 0.5], ['DEMO: Busverkehr in Salzgitter wegen Glätte eingeschränkt', 'Demo-Verkehrsbetriebe', 1], ['DEMO: DWD warnt vor Glatteis in der Region Braunschweig', 'Demo-Rundfunk', 2]],
  night: [['DEMO: DWD warnt vor Glätte durch überfrierende Nässe in der Region Braunschweig', 'Demo-Rundfunk', 5], ['DEMO: Glätteunfall bei Peine am frühen Morgen', 'Demo-Polizei', 26]],
}[SC];
const RSS = () => `<?xml version="1.0"?><rss version="2.0"><channel><title>Demo</title>${NEWS.map(([t, s, h], i) => `<item><title>${t} - ${s}</title><link>https://example.org/demo${i}</link><pubDate>${new Date(now - h * H).toUTCString()}</pubDate><source url="https://example.org">${s}</source></item>`).join('')}</channel></rss>`;

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.host.endsWith('open-meteo.com')) return failModels ? new Response('DEMO: Dienst nicht erreichbar', { status: 503 }) : json(openMeteo(url));
  if (url.host === 'api.met.no') return failModels ? new Response('DEMO: down', { status: 503 }) : json(metno(url));
  if (url.host === 'opendata.dwd.de') {
    if (failModels) return new Response('DEMO: down', { status: 503 });
    const id = url.pathname.match(/single_stations\/(\w+)\//)[1];
    const lat = id === '10454' ? 51.75 : id === '10343' ? 52.42 : 52.27;
    return new Response(makeZip('m.kml', mosmixFor(lat, 10.5)));
  }
  if (url.host === 'maps.dwd.de') {
    const fc = warningFeatures(url.searchParams.get('typeNames') === 'dwd:Warnungen_Landkreise');
    if (url.searchParams.get('typeNames') === 'dwd:Warnungen_Gemeinden') {
      const [la1, lo1, la2, lo2] = url.searchParams.get('bbox').split(',').map(Number);
      fc.features = fc.features.filter((f) => pointInBox(f, (la1 + la2) / 2, (lo1 + lo2) / 2));
    }
    return json(fc);
  }
  if (url.host === 'api.brightsky.dev') {
    if (url.pathname === '/current_weather') return failObs ? new Response('DEMO: down', { status: 503 }) : json(currentWeather(url));
    if (url.pathname === '/radar') return json(radar(url));
    if (url.pathname === '/weather') return json(weather(url));
    if (url.pathname === '/alerts') return json({ alerts: [], location: { warn_cell_id: 103101000, name: 'Stadt Braunschweig' } });
  }
  if (url.host === 'news.google.com') return new Response(url.searchParams.get('q').includes('Braunschweig') ? RSS() : '<rss><channel></channel></rss>');
  throw new Error(`DEMO: kein Abruf von ${url.host}`);
};

const db = await import('../src/db.js');
const monitor = await import('../src/monitor.js');
db.openDb(process.env.DB_PATH);
// Einsatzgebiete der Demo: Braunschweig, Wolfenbüttel, Salzgitter, Wolfsburg, Peine, Goslar (Harz)
for (const l of db.listLocations()) db.updateLocation(l.id, { active: !['Hannover', 'Gifhorn'].includes(l.name) });
const all = async () => { await monitor.jobWarnings(); await monitor.jobObservations(); await monitor.jobMetNorway(); await monitor.jobMosmix(); await monitor.jobModels(); await monitor.jobRadar(); };
console.log(`DEMO: Szenario „${SC}“${FREE ? ' (kostenloser Betrieb)' : ''} wird aufgebaut …`);
if (SC === 'snow' || SC === 'outage') {
  run = 1; await all();                      // früherer Modelllauf: Schnee später und weniger
  db.getDb().prepare('UPDATE assessments SET created_at = ?').run(iso(now - 3 * H));
  run = 2;
}
await all();
await monitor.jobRegionRadar(); await monitor.jobMapWarnings(); await monitor.jobNews();
if (SC === 'outage') {
  failModels = true; failObs = true;
  const old = iso(now - 5.2 * H);
  db.getDb().prepare("UPDATE source_status SET last_success = ? WHERE source IN ('models','observations','metno','mosmix','mosmix_kmz')").run(old);
  db.getDb().prepare("UPDATE snapshots SET fetched_at = ? WHERE kind IN ('models','observations','metno','mosmix')").run(old);
  await all();
}
const { createAndSendReport } = await import('../src/report.js');
await createAndSendReport('evening', { send: false });
const { createApp } = await import('../src/server.js');
const port = Number(process.env.PORT || 8080);
createApp().listen(port, () => console.log(`DEMO (simulierte Daten, Szenario ${SC}) auf http://localhost:${port} – Admin-Token: ${process.env.ADMIN_TOKEN}`));
