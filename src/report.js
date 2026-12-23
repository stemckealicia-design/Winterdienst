// Automatischer Lagebericht: Abendbericht (Ausblick auf die Nacht) und optionaler Morgenbericht.
// Kompakt: Wetterlage, Gefahren, Gefahrenbeginn, Prognoseunsicherheit, relevante Meldungen, mögliche Vorbereitung.
// Alle Inhalte stammen aus der gespeicherten Bewertung – der Bericht trifft keine eigenen Entscheidungen.
import { config, levelIndex, maxLevel } from './config.js';
import * as db from './db.js';
import { HAZARDS } from './engine/risk.js';
import { deliver } from './notify/notifier.js';
import { escapeHtml } from './notify/channels.js';

const H = 3600e3;
const EMOJI = { green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴' };
const LEVEL_WORD = { green: 'Grün', yellow: 'Gelb', orange: 'Orange', red: 'Rot' };
const fmt = (iso, opts) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', ...opts }).format(new Date(iso));
const hm = (iso) => fmt(iso, { hour: '2-digit', minute: '2-digit' });
const dayHm = (iso) => fmt(iso, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const de = (x, d = 1) => (x == null ? '–' : (Math.round(x * 10 ** d) / 10 ** d).toLocaleString('de-DE'));

// Berliner Ortszeit als { date: 'YYYY-MM-DD', minutes: Minuten seit Mitternacht }
export function berlinClock(ms = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

// Ist der Bericht jetzt fällig? Fenster 60 min ab der eingestellten Uhrzeit (überbrückt kurze Neustarts).
export function reportDue(cfg, kind, ms = Date.now(), exists = db.reportExists) {
  if (!cfg?.enabled) return false;
  const { date, minutes } = berlinClock(ms);
  const t = toMin(cfg.time);
  if (!(minutes >= t && minutes < t + 60)) return false;
  return !exists(kind, date);
}

// Mögliche Vorbereitung – regelbasierte Hinweise, KEINE Anweisung
const PREP = {
  snow: (h) => `Räum- und Streufahrzeuge für ${hm(h.start)} bereithalten${h.snow?.median24 ? ` (≈ ${de(h.snow.median24)} cm in 24 h)` : ''}`,
  freezing_rain: (h) => `Eisregen möglich ab ${hm(h.start)}: Feuchtsalz/Sole bereitstellen, Präventivstreuung vor Beginn prüfen`,
  freezing_wet: (h) => `Überfrierende Nässe ab ${hm(h.start)}: Präventivstreuung von Brücken, Rampen und Schattenlagen prüfen`,
  hoarfrost: (h) => `Reifglätte ab ${hm(h.start)}: Kontrollfahrt kritischer Stellen (Brücken, Waldstücke) einplanen`,
  refreeze: (h) => `Schmelzwasser kann ab ${hm(h.start)} wieder gefrieren: Abflussbereiche und Schneereste kontrollieren`,
  ground_frost: (h) => `Bodenfrost ab ${hm(h.start)}: Glättekontrolle am frühen Morgen`,
  temp_drop: (h) => `Rascher Temperaturabfall ab ${hm(h.start)}: nasse Flächen beobachten`,
  zero_crossing: () => 'Wechsel um 0 °C: Straßenzustand engmaschig kontrollieren',
  icy: (h) => `Amtliche Glättewarnung ab ${hm(h.start)}: Einsatzbereitschaft sicherstellen`,
};

export function buildReport(kind, locations, { now = Date.now(), news = [] } = {}) {
  const hours = kind === 'morning' ? 12 : 16; // Abend: bis ca. 9 Uhr, Morgen: bis ca. 16 Uhr
  const until = now + hours * H;
  const inWin = (startIso, endIso) => { const s = Date.parse(startIso); const e = endIso ? Date.parse(endIso) : s + H; return s <= until && e >= now - H; };
  const locs = [];
  for (const loc of locations) {
    const a = db.latestAssessment(loc.id);
    if (!a) { locs.push({ name: loc.name, missing: true }); continue; }
    const rows = (a.hourly || []).filter((r) => { const t = Date.parse(r.time); return t >= now && t <= until; });
    const temps = rows.map((r) => r.temp).filter((x) => x != null);
    const hz = [
      ...(a.hazards || []).filter((h) => levelIndex(h.level) >= 1 && inWin(h.start, h.end)),
      ...(a.official || []).filter((w) => inWin(w.onset, w.expires)).map((w) => ({ hazard: w.hazard || 'icy', label: `DWD: ${w.event}`, level: w.level, start: w.onset, end: w.expires, official: true, confidence: 'amtlich' })),
      ...(a.measured || []).map((m) => ({ hazard: m.hazard, label: `gemessen: ${m.reason}`, level: m.level, start: m.start || a.createdAt, measured: true, confidence: 'Messung' })),
    ].sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
    const level = maxLevel('green', ...hz.map((h) => h.level));
    const stale = !a.complete || now - Date.parse(a.createdAt) > 3 * H;
    locs.push({
      name: loc.name, level, hazards: hz, stale, basis: a.basis, dataIssues: a.dataIssues || [],
      tMin: temps.length ? Math.min(...temps) : null, tMax: temps.length ? Math.max(...temps) : null,
      precip: rows.reduce((s, r) => s + (r.precip || 0), 0), snow: rows.reduce((s, r) => s + (r.snow || 0), 0),
      dangerStart: hz.filter((h) => levelIndex(h.level) >= 2).map((h) => h.start).sort()[0] || null,
      groundMin: rows.map((r) => r.ground).filter((x) => x != null).reduce((m, x) => Math.min(m, x), Infinity),
    });
  }
  const level = maxLevel('green', ...locs.filter((l) => !l.missing).map((l) => l.level));
  const allHz = locs.flatMap((l) => (l.hazards || []).map((h) => ({ ...h, loc: l.name })));
  const prep = [];
  const seen = new Set();
  for (const h of allHz.filter((x) => levelIndex(x.level) >= 1)) {
    const key = h.hazard; if (seen.has(key) || !PREP[key]) continue; seen.add(key);
    prep.push(PREP[key](h));
  }
  const relevantNews = news.filter((n) => ['future', 'current'].includes(n.temporal)).slice(0, 3);
  return { kind, createdAt: new Date(now).toISOString(), until: new Date(until).toISOString(), level, locations: locs, prep, news: relevantNews };
}

export function formatReport(r) {
  const title = r.kind === 'morning' ? 'Morgenbericht' : r.kind === 'evening' ? 'Abendbericht' : 'Lagebericht';
  const L = [];
  L.push(`${EMOJI[r.level]} <b>${title} Winterdienst</b> – ${fmt(r.createdAt, { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`);
  L.push(`Zeitraum bis ${dayHm(r.until)} · Gesamtlage: <b>${LEVEL_WORD[r.level]}</b>`);
  L.push('');
  for (const l of r.locations) {
    if (l.missing) { L.push(`⚪ <b>${escapeHtml(l.name)}</b>: keine Bewertung verfügbar – KEINE Entwarnung`); continue; }
    const wx = `${de(l.tMin)} bis ${de(l.tMax)} °C${l.precip >= 0.1 ? `, ${de(l.precip)} mm` : ', trocken'}${l.snow >= 0.1 ? `, ≈ ${de(l.snow)} cm Schnee` : ''}${Number.isFinite(l.groundMin) ? `, Boden min. ${de(l.groundMin)} °C` : ''}`;
    L.push(`${EMOJI[l.level]} <b>${escapeHtml(l.name)}</b> – ${wx}`);
    for (const h of l.hazards.slice(0, 4)) {
      L.push(`   • ${escapeHtml(h.label || HAZARDS[h.hazard]?.label || h.hazard)} ab ${dayHm(h.start)}${h.confidence ? ` (Sicherheit: ${escapeHtml(h.confidence)})` : ''}`);
    }
    if (!l.hazards.length) L.push('   • keine Gefahr erkannt');
    if (l.stale) L.push('   ⚠️ Datenlage eingeschränkt – Bewertung unsicher');
  }
  const starts = r.locations.filter((l) => l.dangerStart).map((l) => l.dangerStart).sort();
  L.push('');
  L.push(`<b>Erwarteter Gefahrenbeginn:</b> ${starts.length ? dayHm(starts[0]) : 'keiner (≥ Orange) im Zeitraum'}`);
  const basis = r.locations.find((l) => l.basis)?.basis;
  if (basis) L.push(`<b>Prognosegrundlage:</b> ${basis.independent} unabhängige Modellfamilie(n) – ${basis.rating}${basis.missing?.length ? ` (fehlend: ${basis.missing.join(', ')})` : ''}`);
  if (!basis || basis.independent < 3 || r.locations.some((l) => l.missing || l.stale)) {
    L.push(r.level === 'green' ? '⚠️ Keine Gefahr erkannt – bei eingeschränkter Datenbasis aber keine sichere Entwarnung.' : '⚠️ Eingeschränkte Datenbasis – Hinweise vor Ort bestätigen, Einsatz nicht allein darauf stützen.');
  }
  const issues = [...new Set(r.locations.flatMap((l) => l.dataIssues || []))];
  if (issues.length) L.push(`<b>Datenlage:</b> ${escapeHtml(issues.slice(0, 3).join('; '))}`);
  if (r.prep.length) { L.push(''); L.push('<b>Mögliche Vorbereitung</b> (Hinweis, keine Anweisung):'); for (const p of r.prep) L.push(`   • ${escapeHtml(p)}`); }
  if (r.news.length) {
    L.push(''); L.push('<b>Regionale Meldungen</b> (ergänzend, ungeprüft):');
    for (const n of r.news) L.push(`   • ${escapeHtml(n.title)} – ${escapeHtml(n.source || '')}${n.published_at ? `, ${dayHm(n.published_at)}` : ''}`);
  }
  L.push('');
  L.push(`<a href="${config.baseUrl}">Dashboard öffnen</a>`);
  L.push('<i>Entscheidungshilfe, kein Ersatz für lokale Kontrollen.</i>');
  return { html: L.join('\n'), title: `${title} Winterdienst – ${LEVEL_WORD[r.level]}` };
}

export async function createAndSendReport(kind, { now = Date.now(), send = true } = {}) {
  const locations = db.listLocations({ activeOnly: true });
  const r = buildReport(kind, locations, { now, news: db.recentNews(24, 30) });
  const msg = formatReport(r);
  const forDate = berlinClock(now).date;
  const id = db.saveReport({ kind, forDate, level: r.level, text: msg.html, payload: r, status: send ? 'pending' : 'stored' });
  if (send) {
    const status = await deliver({ html: msg.html, title: msg.title, level: r.level, locationId: null, keys: [`report:${kind}:${forDate}:${id}`], kind: `report_${kind}` });
    db.updateReportStatus(id, status);
  }
  return { id, report: r, ...msg };
}

export async function runReports(settings, now = Date.now()) {
  for (const kind of ['evening', 'morning']) {
    if (reportDue(settings[`${kind}Report`], kind, now)) await createAndSendReport(kind, { now });
  }
}
