// Parser-Tests mit nachgebildeten Antwortformaten (Struktur gemäß Quellcode/Doku der Anbieter; Werte SIMULIERT)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, buildUrl } from '../src/sources/openmeteo.js';
import { parseWfs } from '../src/sources/warnings.js';
import { parseFeed, processItems, classifyTemporal, matchTerms } from '../src/sources/news.js';

test('Open-Meteo Multi-Modell-Antwort: Variablen mit Modellsuffix werden je Modell getrennt', () => {
  const t0 = Date.parse('2026-01-15T00:00:00Z') / 1000;
  const json = { hourly: {
    time: [t0, t0 + 3600],
    temperature_2m_icon_d2: [-1.2, -0.8], snowfall_icon_d2: [0.3, 0.1], soil_temperature_0cm_icon_d2: [-0.5, -0.4],
    temperature_2m_ecmwf_ifs025: [-0.5, null], surface_temperature_ecmwf_ifs025: [-2, null],
    temperature_2m_gfs_seamless: [null, null],
  } };
  const s = normalize(json, ['icon_d2', 'ecmwf_ifs025', 'gfs_seamless']);
  assert.equal(s.length, 2, 'GFS ohne Daten wird ausgelassen');
  assert.deepEqual(s[0].temp, [-1.2, -0.8]);
  assert.deepEqual(s[0].snow, [0.3, 0.1]);
  assert.equal(s[0].family, 'dwd');
  assert.deepEqual(s[1].surf, [-2, null]);
  assert.equal(s[1].validUntil, '2026-01-15T00:00:00.000Z');
  assert.equal(s[0].rain[0], null);
});

test('Open-Meteo-URL: freie API ohne Schlüssel, alle Modelle und Variablen', () => {
  const u = new URL(buildUrl({ lat: 52.27, lon: 10.52 }));
  assert.equal(u.host, 'api.open-meteo.com');
  assert.match(u.searchParams.get('models'), /icon_d2.*ecmwf_ifs025/);
  assert.match(u.searchParams.get('hourly'), /snowfall.*soil_temperature_0cm.*surface_temperature/);
});

test('DWD-WFS-GeoJSON wird gelesen, Duplikate (mehrere Gemeinden) entfernt', () => {
  const f = (id, area) => ({ type: 'Feature', properties: { IDENTIFIER: id, EVENT: 'GLÄTTE', SEVERITY: 'Minor', ONSET: '2026-01-15T17:00:00Z', EXPIRES: '2026-01-16T08:00:00Z', HEADLINE: 'Amtliche WARNUNG vor GLÄTTE', DESCRIPTION: 'Es tritt Glätte durch überfrierende Nässe auf.', INSTRUCTION: '', EC_II: '24', AREADESC: area, STATUS: 'Actual' } });
  const w = parseWfs({ features: [f('2.49.0.0.276.0.DWD.PVW.1', 'Stadt Braunschweig'), f('2.49.0.0.276.0.DWD.PVW.1', 'Cremlingen')] });
  assert.equal(w.length, 1);
  assert.equal(w[0].severity, 'minor');
  assert.equal(w[0].eventCode, '24');
});

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title>
<item><title>Glatteis in Braunschweig: Mehrere Unfälle am Morgen - regionalHeute.de</title><link>https://news.example/a1</link><pubDate>Thu, 15 Jan 2026 07:30:00 GMT</pubDate><source url="https://regionalheute.de">regionalHeute.de</source></item>
<item><title>Glatteis in Braunschweig: mehrere Unfälle am Morgen - Braunschweiger Zeitung</title><link>https://news.example/a2</link><pubDate>Thu, 15 Jan 2026 08:00:00 GMT</pubDate><source url="https://braunschweiger-zeitung.de">Braunschweiger Zeitung</source></item>
<item><title>DWD warnt vor Schneefall im Harz ab Freitag - NDR</title><link>https://news.example/a3</link><pubDate>Thu, 15 Jan 2026 10:00:00 GMT</pubDate><source url="https://ndr.de">NDR</source></item>
<item><title>Eintracht gewinnt in Wolfsburg - Sport</title><link>https://news.example/a4</link><pubDate>Thu, 15 Jan 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;

test('Nachrichten: Relevanz, Region, Duplikat-Cluster, Zeitbezug (SIMULIERTE Meldungen)', () => {
  const items = parseFeed(RSS, { id: 'g', name: 'Google News', kind: 'search', regional: false });
  assert.equal(items.length, 4);
  assert.equal(items[0].source, 'regionalHeute.de');
  const out = processItems(items, { now: Date.parse('2026-01-15T12:00:00Z'), areas: [{ name: 'Braunschweig', lat: 52.27, lon: 10.53 }, { name: 'Goslar (Harz)', lat: 51.9, lon: 10.43 }] });
  assert.equal(out.length, 3, 'Sportmeldung ausgefiltert');
  assert.equal(out[0].cluster, out[1].cluster, 'gleiche Meldung zweier Portale wird gebündelt');
  assert.equal(out[0].temporal, 'past');
  assert.equal(out[2].temporal, 'future');
  assert.match(out[2].cluster, /^dwd:schnee:/);
  assert.ok(out[2].regions.includes('Harz'));
});

test('Schwache Begriffe allein lösen keine Relevanz aus', () => {
  assert.equal(matchTerms('Glatt gewonnen: Wolfsburg siegt').relevant, false);
  assert.equal(matchTerms('Überfrierende Nässe auf der A2').relevant, true);
  assert.equal(classifyTemporal('Derzeit Chaos auf den Straßen', new Date().toISOString()), 'current');
});

test('Nachrichten: nur mit Bezug zu aktiven Einsatzgebieten (SIMULIERTE Meldungen)', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const it = (title, extra = {}) => ({ title, description: '', url: `https://n.example/${encodeURIComponent(title)}`, source: 'Test', publishedAt: '2026-12-22T08:00:00Z', ...extra });
  const areas = [{ name: 'Braunschweig', lat: 52.2689, lon: 10.5268 }, { name: 'Wolfenbüttel', lat: 52.1622, lon: 10.5372 }, { name: 'Salzgitter', lat: 52.1548, lon: 10.3335 }];
  const rejected = [];
  const out = processItems([
    it('Glättewarnung für die Stadt Ingolstadt, den Kreis Freising und weitere Gebiete'),
    it('Glättewarnung für die Stadt Salzgitter, den Kreis Goslar und weitere Gebiete'),
    it('Glatteis im Landkreis Wolfenbüttel: Streudienst im Einsatz'),
    it('Schneefall: Unfall auf der A39 bei Cremlingen'),
    it('DWD warnt: Wintereinbruch in Niedersachsen mit Schneefall'),
    it('Eisregen in Bayern und Hessen – DWD warnt'),
    it('Wintereinbruch in Ostfriesland und Niedersachsen'),
    it('Glätte in Wolfsburg'), // Wolfsburg ist hier kein aktives Einsatzgebiet
    it('A2: Glätte – Fahrbahn gesperrt', { coord: { lat: 52.36, lon: 10.62 }, road: 'A2' }), // bei Braunschweig
    it('A2: Glätte – Fahrbahn gesperrt bei Bielefeld', { coord: { lat: 52.02, lon: 8.53 }, road: 'A2' }),
  ], { now, areas, rejected });
  const titles = out.map((n) => n.title);
  assert.deepEqual(titles, [
    'Glättewarnung für die Stadt Salzgitter, den Kreis Goslar und weitere Gebiete',
    'Glatteis im Landkreis Wolfenbüttel: Streudienst im Einsatz',
    'Schneefall: Unfall auf der A39 bei Cremlingen',
    'DWD warnt: Wintereinbruch in Niedersachsen mit Schneefall',
    'A2: Glätte – Fahrbahn gesperrt',
  ]);
  assert.ok(out[3].regions[0].includes('überregional'));
  assert.match(out[4].regions[0], /^Braunschweig \(\d+ km\)$/);
  assert.equal(rejected.length, 5);
});
