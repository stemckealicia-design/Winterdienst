// Eigene Open-Meteo-Instanz (OPEN_METEO_URL): Abfrage an die Instanz, MOSMIX bleibt Hauptquelle, Ortssuche ohne Open-Meteo
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DISABLE_SCHEDULER = '1';
process.env.OPEN_METEO_URL = 'http://openmeteo:8080/';
process.env.OPEN_METEO_API_KEY = 'darf-nicht-mitgesendet-werden';
const { config } = await import('../src/config.js');
const { buildUrl } = await import('../src/sources/openmeteo.js');
const monitor = await import('../src/monitor.js');

test('Eigene Instanz: Betriebsart, Abfrage-URL ohne Schlüssel, Rückfall-Hauptquelle MOSMIX', () => {
  assert.equal(config.openMeteoMode, 'selfhosted');
  const u = new URL(buildUrl({ lat: 52.27, lon: 10.52 }));
  assert.equal(u.origin, 'http://openmeteo:8080');
  assert.equal(u.pathname, '/v1/forecast');
  assert.equal(u.searchParams.get('apikey'), null);
  assert.ok(u.searchParams.get('models').includes('gfs_seamless'));
  const p = monitor.sourcePlan();
  assert.equal(p.openMeteo, true);
  assert.equal(p.primary, 'mosmix');
  assert.ok(p.sources.includes('models'));
  for (const f of ['dwd', 'ecmwf', 'noaa', 'meteofrance', 'ukmo']) assert.ok(p.expected.includes(f), f);
});

test('Eigene Instanz: Ortssuche über OpenStreetMap, nicht über die öffentliche Open-Meteo-API', async () => {
  const hosts = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => { hosts.push(new URL(String(url)).host); return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }); };
  try { const { geocode } = await import('../src/sources/geocode.js'); await geocode('Cremlingen').catch(() => {}); } finally { globalThis.fetch = orig; }
  assert.ok(!hosts.some((h) => h.includes('open-meteo')), hosts.join(','));
});
