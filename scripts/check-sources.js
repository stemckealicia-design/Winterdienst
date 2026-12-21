// Prüft alle konfigurierten Live-Quellen einmalig für Braunschweig und zeigt das Ergebnis.
// Aufruf nach der Installation auf dem Server: npm run check-sources
import { fetchModels } from '../src/sources/openmeteo.js';
import { fetchCurrent, fetchHourly, fetchRadar, fetchAlerts } from '../src/sources/brightsky.js';
import { fetchWfsWarnings } from '../src/sources/warnings.js';
import { DEFAULT_FEEDS, AUTOBAHN_ROADS, fetchFeed, fetchAutobahn, processItems } from '../src/sources/news.js';

const loc = { lat: 52.2689, lon: 10.5268, name: 'Braunschweig' };
const results = [];
async function check(name, fn) {
  const t = Date.now();
  try { const info = await fn(); results.push({ Quelle: name, Status: 'OK', Info: info, ms: Date.now() - t }); } catch (e) { results.push({ Quelle: name, Status: 'FEHLER', Info: e.message.slice(0, 120), ms: Date.now() - t }); }
}
await check('Open-Meteo Multi-Modell', async () => { const r = await fetchModels(loc); return r.series.map((s) => `${s.label}${s.surf.some((x) => x !== null) ? '' : ' (ohne Oberfl.)'}${s.soil0.some((x) => x !== null) ? '' : ' (ohne Boden0)'}`).join(', '); });
await check('DWD WFS Warnungen', async () => { const w = await fetchWfsWarnings(loc); return `${w.length} Warnungen ${w.map((x) => x.event).join(', ')}`; });
await check('Bright Sky Alerts', async () => { const a = await fetchAlerts(loc); return `Warnzelle ${a.warnCellId} ${a.warnCellName}, ${a.alerts.length} Warnungen`; });
await check('Bright Sky Messung', async () => { const c = await fetchCurrent(loc); return `${c.station}: ${c.temp} °C, ${c.timestamp}`; });
await check('Bright Sky MOSMIX', async () => { const h = await fetchHourly(loc); return `${h.mosmix.length} Prognosestunden (${h.mosmixStation}), ${h.observations.length} Messstunden`; });
await check('Bright Sky Radar', async () => { const r = await fetchRadar(loc); return `${r.frames.length} Frames, ${r.frames[0]?.time} … ${r.frames.at(-1)?.time}`; });
for (const f of DEFAULT_FEEDS) await check(`Feed: ${f.name}`, async () => { const items = await fetchFeed(f); return `${items.length} Einträge, ${processItems(items).length} relevant`; });
for (const r of AUTOBAHN_ROADS) await check(`Autobahn ${r}`, async () => { const w = await fetchAutobahn(r); return `${w.length} Warnmeldungen`; });
console.table(results);
process.exit(results.some((r) => r.Status !== 'OK' && !r.Quelle.startsWith('Feed')) ? 1 : 0);
