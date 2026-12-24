// Regionaler Nachrichten- und Verkehrsmonitor.
// Nur offizielle/öffentliche Feeds (RSS, Google-News-RSS-Suche, Autobahn-API). Keine Umgehung von Bezahlschranken:
// es werden ausschließlich Überschrift, Anrisstext, Quelle, Datum und Link gespeichert.
// Nachrichten sind EXTERNE DATEN – sie lösen niemals eine Warnstufe oder Benachrichtigung aus.
import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { fetchText, fetchJson } from '../http.js';

export const WINTER_TERMS = [
  'glatteis', 'eisregen', 'blitzeis', 'schneefall', 'schneewarnung', 'wintereinbruch', 'überfrierende nässe',
  'überfrierend', 'bodenfrost', 'reifglätte', 'temperatursturz', 'schneeverwehung', 'glätte', 'glatt', 'schnee',
  'frost', 'winterdienst', 'streudienst', 'räumdienst', 'straßenverhältnisse', 'gefrierender regen', 'eisglätte', 'schneeglätte',
];
// Begriffe, die allein zu unspezifisch sind (nur zusammen mit einem starken Begriff relevant)
const WEAK = new Set(['glatt', 'frost', 'schnee']);

// Geografische Zuordnung. Eine Meldung erscheint nur mit Bezug zu einem AKTIVEN Einsatzgebiet:
//  1. lokal: Ort, Stadtteil, Gemeinde oder Landkreis eines Einsatzgebiets
//  2. regional: Bezeichnungen der Region Braunschweig (z. B. „Südostniedersachsen“), Nachbarkreis Helmstedt,
//     Autobahnen, die nur durch die Region führen (A39, A391, A395)
//  3. überregional: Niedersachsen/Norddeutschland/bundesweit – nur bei einer echten Wetterentwicklung
//     (Unwetter, Wintereinbruch, DWD-Warnung …) und ohne Schwerpunkt auf einer anderen Region
// Meldungen, die eine fremde Stadt, einen fremden Kreis oder ein anderes Bundesland nennen, aber keinen
// unserer Orte, werden verworfen (z. B. „Glättewarnung für die Stadt Ingolstadt“).
export const AREA_PLACES = {
  braunschweig: ['Braunschweig', 'Querum', 'Lehndorf', 'Stöckheim', 'Rüningen', 'Veltenhof', 'Riddagshausen', 'Heidberg', 'Melverode', 'Volkmarode', 'Gliesmarode', 'Bienrode', 'Waggum', 'Lamme', 'Timmerlah', 'Broitzem'],
  wolfenbüttel: ['Wolfenbüttel', 'Cremlingen', 'Schöppenstedt', 'Sickte', 'Schladen', 'Hornburg', 'Remlingen', 'Baddeckenstedt', 'Oderwald', 'Dettum', 'Börßum', 'Evessen', 'Denkte', 'Elm-Asse', 'Asse'],
  salzgitter: ['Salzgitter', 'Lebenstedt', 'Thiede', 'Gebhardshagen', 'Watenstedt', 'Salder', 'Lichtenberg'],
  wolfsburg: ['Wolfsburg', 'Fallersleben', 'Vorsfelde', 'Detmerode', 'Westhagen', 'Ehmen', 'Mörse', 'Hattorf', 'Heiligendorf', 'Sandkamp'],
  peine: ['Peine', 'Vechelde', 'Edemissen', 'Ilsede', 'Lengede', 'Hohenhameln', 'Wendeburg', 'Peiner Land'],
  gifhorn: ['Gifhorn', 'Meinersen', 'Wittingen', 'Sassenburg', 'Papenteich', 'Isenbüttel', 'Wesendorf', 'Brome', 'Hankensbüttel', 'Boldecker Land'],
  hannover: ['Hannover', 'Langenhagen', 'Laatzen', 'Garbsen', 'Lehrte', 'Hemmingen', 'Ronnenberg', 'Seelze'],
  goslar: ['Goslar', 'Bad Harzburg', 'Seesen', 'Langelsheim', 'Clausthal', 'Clausthal-Zellerfeld', 'Braunlage', 'Liebenburg', 'Vienenburg', 'Oberharz', 'Nordharz', 'Harz'],
};
export const REGIONAL_TERMS = ['Region Braunschweig', 'Braunschweiger Land', 'Großraum Braunschweig', 'Südostniedersachsen', 'Südost-Niedersachsen', 'Ostniedersachsen', 'Helmstedt', 'Königslutter', 'Schöningen', 'Elm', 'A39', 'A391', 'A395'];
export const SUPRA_TERMS = ['Niedersachsen', 'Norddeutschland', 'Norden Deutschlands', 'Nordhälfte', 'Deutschland', 'bundesweit', 'Tiefland'];
const DEVELOPMENT = /(droht|drohen|erwartet|wetter|unwetter|wintereinbruch|kältewelle|dauerfrost|glatteis|eisregen|blitzeis|schneefall|schneechaos|schneewalze|warnt|warnung|\bdwd\b|wetterdienst|wetterlage|prognose|vorhersage)/i;
// Andere Bundesländer, Großstädte und Landschaften – nennt eine Meldung nur solche, fehlt der Bezug zu uns
const FOREIGN = ['Bayern', 'Baden-Württemberg', 'Hessen', 'Nordrhein-Westfalen', 'NRW', 'Sachsen', 'Sachsen-Anhalt', 'Thüringen', 'Brandenburg', 'Berlin', 'Hamburg', 'Bremen', 'Schleswig-Holstein', 'Mecklenburg', 'Rheinland-Pfalz', 'Saarland', 'München', 'Köln', 'Frankfurt', 'Stuttgart', 'Leipzig', 'Dresden', 'Nürnberg', 'Ingolstadt', 'Düsseldorf', 'Dortmund', 'Essen', 'Magdeburg', 'Erfurt', 'Kassel', 'Bielefeld', 'Münster', 'Osnabrück', 'Oldenburg', 'Göttingen', 'Lüneburg', 'Celle', 'Hildesheim', 'Ostfriesland', 'Emsland', 'Küste', 'Nordsee', 'Ostsee', 'Heide', 'Alpen', 'Schwarzwald', 'Erzgebirge', 'Sauerland', 'Eifel', 'Rhön', 'Allgäu', 'Österreich', 'Schweiz'];
// Für Rückwärtskompatibilität (KI-Auswertung, Tests): alle bekannten Bezeichnungen
export const REGION_TERMS = [...new Set([...Object.values(AREA_PLACES).flat(), ...REGIONAL_TERMS])];

const esc = (r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text, w) => new RegExp(`(^|[^\\wäöüß-])${esc(w)}([^\\wäöüß]|$)`, 'i').test(text);
const keyOf = (name) => String(name).toLowerCase().replace(/\s*\(.*\)/, '').trim();

// Ortsliste der aktiven Einsatzgebiete (bekannte Gebiete mit Gemeinden; eigene Orte mit ihrem Namen)
export function areaGazetteer(areaNames = ['Braunschweig', 'Wolfenbüttel', 'Salzgitter']) {
  const local = new Set(); const landkreise = [];
  for (const n of areaNames) {
    const k = keyOf(n);
    const places = AREA_PLACES[k] || [n.replace(/\s*\(.*\)/, '')];
    for (const p of places) local.add(p);
    if (AREA_PLACES[k] && !['braunschweig', 'salzgitter', 'wolfsburg'].includes(k)) landkreise.push(places[0]); // kreisfreie Städte ohne Landkreis
  }
  return { local: [...local], landkreise };
}

// Geografische Einordnung: { scope: 'local'|'regional'|'supra'|null, regions: [...] }
export function geoRelevance(text, gaz = areaGazetteer()) {
  const local = gaz.local.filter((p) => hasWord(text, p));
  // Landkreis-Nennungen („Landkreis Peine“, „Kreis Gifhorn“) zählen als lokal
  for (const lk of gaz.landkreise) if (new RegExp(`(land)?kreis(es)?\\s+${esc(lk)}`, 'i').test(text) && !local.includes(lk)) local.push(lk);
  if (local.length) return { scope: 'local', regions: local };
  const regional = REGIONAL_TERMS.filter((p) => hasWord(text, p));
  if (regional.length) return { scope: 'regional', regions: regional };
  const supra = SUPRA_TERMS.filter((p) => hasWord(text, p));
  // fremde Orte: Liste oder „Stadt/Kreis/Landkreis/Region X“ mit unbekanntem X
  const named = [...text.matchAll(/\b(?:Stadt|Landkreis|Kreis|Region|Gemeinde)\s+([A-ZÄÖÜ][\wäöüß-]+)/g)].map((m) => m[1]);
  const foreign = FOREIGN.some((p) => hasWord(text, p)) || named.some((n) => !REGION_TERMS.some((r) => r.toLowerCase() === n.toLowerCase()));
  if (supra.length && !foreign && DEVELOPMENT.test(text)) return { scope: 'supra', regions: supra.map((x) => `${x} (überregional)`) };
  return { scope: null, regions: [] };
}

const gnews = (q) => `https://news.google.com/rss/search?${new URLSearchParams({ q, hl: 'de', gl: 'DE', ceid: 'DE:de' })}`;
const W = '(Glätte OR Glatteis OR Eisregen OR Blitzeis OR Schneefall OR Schnee OR Wintereinbruch OR "überfrierende Nässe" OR Reifglätte OR Winterdienst)';

// Standard-Feedliste (in den Einstellungen erweiterbar). verified=false → Adresse aus Recherche, noch nicht live bestätigt.
export const DEFAULT_FEEDS = [
  { id: 'gnews-region', name: 'Google News: Region Braunschweig', url: gnews(`${W} (Braunschweig OR Wolfenbüttel OR Salzgitter OR Wolfsburg OR Peine OR Gifhorn) when:3d`), regional: true, kind: 'search' },
  { id: 'gnews-harz', name: 'Google News: Harz/Hannover', url: gnews(`${W} (Harz OR Goslar OR Hannover OR Hildesheim) when:3d`), regional: true, kind: 'search' },
  { id: 'gnews-ndr', name: 'NDR Niedersachsen (via Google News)', url: gnews(`${W} site:ndr.de when:3d`), regional: false, kind: 'search' },
  { id: 'gnews-bz', name: 'Braunschweiger Zeitung (via Google News)', url: gnews(`${W} site:braunschweiger-zeitung.de when:3d`), regional: true, kind: 'search' },
  { id: 'gnews-rh', name: 'regionalHeute (via Google News)', url: gnews(`${W} site:regionalheute.de when:3d`), regional: true, kind: 'search' },
  { id: 'haz', name: 'HAZ', url: 'https://www.haz.de/arc/outboundfeeds/rss/', regional: false, kind: 'rss', verified: false },
  { id: 'waz', name: 'Wolfsburger Allgemeine', url: 'https://www.waz-online.de/arc/outboundfeeds/rss/', regional: true, kind: 'rss', verified: false },
  { id: 'polizei-bs', name: 'Polizeidirektion Braunschweig (Presseportal)', url: 'https://www.presseportal.de/rss/dienststelle_11554.rss2', regional: true, kind: 'rss', verified: false },
];
export const AUTOBAHN_ROADS = ['A2', 'A39', 'A391', 'A7'];

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text' });
const txt = (v) => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));
const stripHtml = (s) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const norm = (s) => s.toLowerCase().normalize('NFC');

export function parseFeed(xml, feed) {
  const doc = parser.parse(xml);
  const items = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? [];
  return (Array.isArray(items) ? items : [items]).map((it) => {
    let title = stripHtml(txt(it.title));
    let source = txt(it.source) || feed.name;
    // Google News hängt " - Quelle" an den Titel
    if (feed.kind === 'search') { const m = title.match(/^(.*) - ([^-]+)$/); if (m) { title = m[1].trim(); source = txt(it.source) || m[2].trim(); } }
    const link = txt(it.link?.['@href'] ?? it.link) || txt(it.guid);
    const pub = txt(it.pubDate || it.published || it.updated || it['dc:date']);
    return {
      title, url: link, source, feed: feed.id,
      description: feed.kind === 'search' ? '' : stripHtml(txt(it.description || it.summary)).slice(0, 400),
      publishedAt: pub && !Number.isNaN(Date.parse(pub)) ? new Date(pub).toISOString() : null,
      regionalFeed: !!feed.regional,
    };
  }).filter((x) => x.title && x.url);
}

export function matchTerms(text) {
  const t = norm(text);
  const found = WINTER_TERMS.filter((w) => new RegExp(`(^|[^a-zäöüß])${w}`, 'i').test(t));
  const strong = found.filter((w) => !WEAK.has(w));
  return { found, relevant: strong.length > 0 || found.length >= 2 };
}

export function matchRegions(text, extra = []) {
  const terms = [...new Set([...REGION_TERMS, ...extra])];
  return terms.filter((r) => new RegExp(`(^|[^\\wäöüß])${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\wäöüß]|$)`, 'i').test(text));
}

// Zeitbezug: zukünftiges Ereignis, aktuelle Beobachtung oder vergangenes Ereignis (Heuristik)
export function classifyTemporal(text, publishedAt, now = Date.now()) {
  const t = norm(text);
  const score = { future: 0, current: 0, past: 0 };
  for (const w of ['erwartet', 'droht', 'drohen', 'warnt', 'warnung', 'prognose', 'vorhersage', 'soll', 'sollen', 'kommende', 'ab montag', 'ab dienstag', 'ab mittwoch', 'ab donnerstag', 'ab freitag', 'ab samstag', 'ab sonntag', 'am wochenende', 'bevor', 'rechnen', 'könnte', 'in der nacht zu']) if (t.includes(w)) score.future++;
  if (/(^|[^a-zäöüß])morgen([^a-zäöüß]|$)/.test(t.replace(/(am|heute|gestern|diesen|jeden) morgen/g, ''))) score.future++;
  for (const w of ['aktuell', 'derzeit', 'momentan', 'heute', 'jetzt', 'im einsatz', 'chaos', 'live', 'ticker', 'seit dem morgen', 'gerade']) if (t.includes(w)) score.current++;
  for (const w of ['gestern', 'hatte', 'war ', 'waren', 'kam es', 'verunglückt', 'unfälle', 'unfall', 'bilanz', 'verletzt', 'zusammengestoßen', 'rutschte', 'geriet', 'in der nacht']) if (t.includes(w)) score.past++;
  const ageH = publishedAt ? (now - Date.parse(publishedAt)) / 3600e3 : 0;
  if (ageH > 36) score.past += 2;
  else if (ageH > 18) score.past += 0.5;
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return best[1] === 0 ? (ageH > 24 ? 'past' : 'current') : best[0];
}

const STOP = new Set(['der', 'die', 'das', 'und', 'in', 'im', 'am', 'an', 'auf', 'für', 'mit', 'von', 'zu', 'ist', 'es', 'ein', 'eine', 'den', 'dem', 'des', 'bei', 'nach', 'so', 'wie', 'was', 'aus', 'nicht', 'auch', 'wird', 'werden', 'sich']);
export const tokens = (s) => new Set(norm(s).replace(/[^a-zäöüß0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
export function similarity(a, b) {
  const A = tokens(a); const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}
const hazardOf = (text) => {
  const t = norm(text);
  if (/eisregen|glatteis|blitzeis|gefrierender regen/.test(t)) return 'eisregen';
  if (/schnee/.test(t)) return 'schnee';
  if (/glätte|überfrier|reif/.test(t)) return 'glaette';
  if (/frost/.test(t)) return 'frost';
  return 'winter';
};

// Cluster: gleiche/ähnliche Meldung oder Artikel, die auf derselben DWD-Warnung beruhen
export function assignCluster(item, existing) {
  const text = `${item.title} ${item.description}`;
  const day = (item.publishedAt || new Date().toISOString()).slice(0, 10);
  if (/\b(dwd|deutsche[rn]? wetterdienst|unwetterwarnung|wetterwarnung)\b/i.test(text)) return `dwd:${hazardOf(text)}:${day}`;
  for (const e of existing) {
    if (similarity(item.title, e.title) >= 0.45) return e.cluster;
  }
  return `n:${createHash('sha1').update(item.title).digest('hex').slice(0, 10)}`;
}

export const newsId = (url, title) => createHash('sha1').update(url.replace(/[?#].*$/, '') + '|' + norm(title)).digest('hex').slice(0, 20);

export async function fetchFeed(feed) {
  const xml = await fetchText(feed.url, { timeoutMs: 20000, retries: 1, headers: { Accept: 'application/rss+xml, application/xml, text/xml' } });
  return parseFeed(xml, feed);
}

// Autobahn-API (Autobahn GmbH des Bundes): Verkehrswarnungen je Autobahn, gefiltert auf Winterbezug
export async function fetchAutobahn(road) {
  const json = await fetchJson(`https://verkehr.autobahn.de/o/autobahn/${encodeURIComponent(road)}/services/warning`, { timeoutMs: 20000, retries: 1 });
  const list = json.warning || json.warnings || [];
  return list.map((w) => {
    const desc = Array.isArray(w.description) ? w.description.join(' ') : String(w.description || '');
    return {
      title: `${road}: ${w.title || ''} ${w.subtitle || ''}`.trim(), url: `https://verkehr.autobahn.de/o/autobahn/${road}/services/warning#${w.identifier || ''}`,
      source: 'Autobahn GmbH', feed: `autobahn-${road}`, description: desc.slice(0, 400),
      publishedAt: w.startTimestamp && !Number.isNaN(Date.parse(w.startTimestamp)) ? new Date(w.startTimestamp).toISOString() : null,
      // Autobahnen reichen weit über die Region hinaus → Zuordnung über die Koordinate der Meldung
      coord: w.coordinate && Number.isFinite(Number(w.coordinate.lat)) ? { lat: Number(w.coordinate.lat), lon: Number(w.coordinate.long ?? w.coordinate.lon) } : null,
      road,
    };
  });
}

// Filtert und reichert Rohmeldungen an; gibt nur winterdienstrelevante zurück
const distKm = (a, b) => { const r = Math.PI / 180; const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r); const y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6371; };
export const ROAD_RADIUS_KM = 30;

// areas: aktive Einsatzgebiete [{ name, lat, lon }]; ohne Angabe die Standardgebiete
export function processItems(items, { known = [], areas = null, now = Date.now(), rejected = null } = {}) {
  const out = [];
  const pool = [...known];
  const act = areas || [{ name: 'Braunschweig', lat: 52.2689, lon: 10.5268 }, { name: 'Wolfenbüttel', lat: 52.1622, lon: 10.5372 }, { name: 'Salzgitter', lat: 52.1548, lon: 10.3335 }];
  const gaz = areaGazetteer(act.map((a) => a.name));
  for (const it of items) {
    const text = `${it.title} ${it.description}`;
    const terms = matchTerms(text);
    if (!terms.relevant) continue;
    let regions;
    if (it.coord && Number.isFinite(it.coord.lat) && Number.isFinite(it.coord.lon)) {
      const near = act.filter((a) => Number.isFinite(a.lat)).map((a) => ({ a, d: distKm(a, it.coord) })).sort((x, y) => x.d - y.d)[0];
      if (!near || near.d > ROAD_RADIUS_KM) { rejected?.push({ title: it.title, reason: `${it.road || 'Meldung'} außerhalb der Einsatzgebiete` }); continue; }
      regions = [`${near.a.name.replace(/\s*\(.*\)/, '')} (${Math.round(near.d)} km)`];
    } else {
      const g = geoRelevance(text, gaz);
      if (!g.scope) { rejected?.push({ title: it.title, reason: 'kein Bezug zu den Einsatzgebieten' }); continue; }
      regions = g.regions;
    }
    if (it.publishedAt && now - Date.parse(it.publishedAt) > 5 * 86400e3) continue;
    const id = newsId(it.url, it.title);
    if (pool.some((p) => p.id === id || (similarity(p.title, it.title) >= 0.8 && p.source === it.source))) continue; // Duplikat
    const n = { ...it, id, terms: terms.found, regions, temporal: classifyTemporal(text, it.publishedAt, now) };
    n.cluster = assignCluster(n, pool);
    pool.push(n); out.push(n);
  }
  return out;
}
