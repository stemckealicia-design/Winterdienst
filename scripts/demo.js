// DEMO-MODUS: startet das Dashboard mit SIMULIERTEN Daten (ohne Internetzugriff).
// Nur zur Vorführung/Entwicklung. Das Dashboard zeigt dauerhaft ein "DEMO – simulierte Daten"-Banner.
process.env.DEMO_MODE = '1';
process.env.DISABLE_SCHEDULER = '1';
process.env.DB_PATH = process.env.DB_PATH || ':memory:';
process.env.ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'demo-admin-token-123456';

const now = Date.now();
const h0 = Math.floor(now / 3600e3) * 3600;
const iso = (ms) => new Date(ms).toISOString();

// Simuliertes Szenario: Regen am Nachmittag, nachts Aufklaren mit Frost (überfrierende Nässe),
// morgen Nachmittag Schneefall bei −1 °C, modellabhängig unterschiedlich stark.
function sim(m, i) {
  const h = i - 24; // Stunde relativ zu jetzt
  const shift = { icon_d2: 0, icon_eu: 0, knmi_harmonie_arome_europe: 1, ecmwf_ifs025: 1, gfs_seamless: 3, meteofrance_seamless: -1, ukmo_seamless: 2 }[m] || 0;
  const amp = { gfs_seamless: 0.4, ukmo_seamless: 0.7 }[m] ?? 1;
  const diurnal = Math.sin(((h + 15) / 24) * 2 * Math.PI) * 2.5;
  let temp = 1.5 + diurnal - Math.max(0, h - 4) * 0.06 + shift * 0.15;
  let rain = 0; let snow = 0;
  if (h >= -3 && h < 3) rain = 0.6;
  if (h >= 26 + shift && h < 33 + shift) { snow = 0.5 * amp; temp = Math.min(temp, -0.8); }
  return { temp: +temp.toFixed(1), dew: +(temp - 1.2).toFixed(1), rain, snow, precip: rain + snow / 0.7, soil: +(temp - 0.8).toFixed(1) };
}
function openMeteo(url) {
  const models = url.searchParams.get('models').split(',');
  const time = Array.from({ length: 24 * 8 }, (_, i) => h0 + (i - 24) * 3600);
  const hourly = { time };
  for (const m of models) {
    const lim = m === 'icon_d2' ? 72 : m === 'knmi_harmonie_arome_europe' ? 84 : 24 * 8;
    const v = time.map((_, i) => (i < lim ? sim(m, i) : null));
    hourly[`temperature_2m_${m}`] = v.map((x) => x?.temp ?? null);
    hourly[`dew_point_2m_${m}`] = v.map((x) => x?.dew ?? null);
    hourly[`rain_${m}`] = v.map((x) => x?.rain ?? null);
    hourly[`snowfall_${m}`] = v.map((x) => x?.snow ?? null);
    hourly[`precipitation_${m}`] = v.map((x) => x?.precip ?? null);
    hourly[`relative_humidity_2m_${m}`] = v.map((x) => (x ? 88 : null));
    hourly[`${m.startsWith('ecmwf') || m.startsWith('ukmo') ? 'surface_temperature' : 'soil_temperature_0cm'}_${m}`] = v.map((x) => x?.soil ?? null);
  }
  return { elevation: 75, hourly };
}
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Demo</title>
<item><title>DEMO: DWD warnt vor Glätte durch überfrierende Nässe in der Region Braunschweig - Demo-Quelle</title><link>https://example.org/demo1</link><pubDate>${new Date(now - 2 * 3600e3).toUTCString()}</pubDate><source url="https://example.org">Demo-Quelle</source></item>
<item><title>DEMO: Schneefall im Harz erwartet – Winterdienst in Goslar in Bereitschaft - Demo-Quelle 2</title><link>https://example.org/demo2</link><pubDate>${new Date(now - 5 * 3600e3).toUTCString()}</pubDate><source url="https://example.org">Demo-Quelle 2</source></item>
<item><title>DEMO: Glätteunfälle auf der A2 bei Peine am Morgen - Demo-Quelle 3</title><link>https://example.org/demo3</link><pubDate>${new Date(now - 30 * 3600e3).toUTCString()}</pubDate><source url="https://example.org">Demo-Quelle 3</source></item>
</channel></rss>`;

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const json = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
  if (url.host.endsWith('open-meteo.com')) return json(openMeteo(url));
  if (url.host === 'maps.dwd.de') return json({ features: [{ properties: { IDENTIFIER: 'DEMO-1', EVENT: 'GLÄTTE', SEVERITY: 'Minor', ONSET: iso(now + 6 * 3600e3), EXPIRES: iso(now + 16 * 3600e3), HEADLINE: 'DEMO: Amtliche WARNUNG vor GLÄTTE', DESCRIPTION: 'DEMO – simulierte Warnung: Es tritt Glätte durch überfrierende Nässe auf.', STATUS: 'Actual' } }] });
  if (url.pathname === '/current_weather') return json({ weather: { timestamp: iso(now - 10 * 60e3), source_id: 1, temperature: 1.4, dew_point: 0.6, relative_humidity: 94, precipitation_60: 0.2, condition: 'rain' }, sources: [{ id: 1, station_name: 'DEMO-Station', distance: 6000, observation_type: 'synop' }] });
  if (url.pathname === '/radar') return json({ radar: Array.from({ length: 25 }, (_, i) => ({ timestamp: iso(now + (i * 5 - 10) * 60e3), source: 'DEMO', precipitation_5: [[i < 12 ? 3 : 0, 2], [1, i < 12 ? 4 : 0]] })), latlon_position: { x: 0, y: 0 } });
  if (url.pathname === '/weather') return json({ weather: Array.from({ length: 48 }, (_, i) => ({ timestamp: iso((h0 + i * 3600) * 1000), source_id: 9, temperature: sim('icon_eu', i + 24).temp + 0.3, dew_point: 0, precipitation: 0.1, condition: i > 26 && i < 33 ? 'snow' : 'dry' })), sources: [{ id: 9, station_name: 'DEMO-MOSMIX', observation_type: 'forecast' }] });
  if (url.host === 'news.google.com') return new Response(url.searchParams.get('q').includes('Braunschweig') ? RSS : '<rss><channel></channel></rss>');
  throw new Error(`DEMO: kein Abruf von ${url.host}`);
};

const db = await import('../src/db.js');
const monitor = await import('../src/monitor.js');
db.openDb(process.env.DB_PATH);
for (const id of [2, 3]) db.updateLocation(id, { active: id === 2 });
await monitor.jobModels(); await monitor.jobMosmix(); await monitor.jobObservations(); await monitor.jobRadar(); await monitor.jobWarnings(); await monitor.jobNews();
const { createApp } = await import('../src/server.js');
const port = Number(process.env.PORT || 8080);
createApp().listen(port, () => console.log(`DEMO (simulierte Daten) auf http://localhost:${port} – Admin-Token: ${process.env.ADMIN_TOKEN}`));
