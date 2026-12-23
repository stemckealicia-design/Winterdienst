// Entscheidet, ob und wie Änderungen gemeldet werden: Schwellen, Nachtruhe, Duplikatschutz, Bündelung.
import { config, levelIndex, LEVEL_LABEL } from '../config.js';
import * as db from '../db.js';
import { HAZARDS, fmtTime } from '../engine/risk.js';
import { sendTelegram, sendNtfy, sendPushAll, escapeHtml, channelsConfigured } from './channels.js';

const H = 3600e3;
const EMOJI = { green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴' };
const KIND_ALWAYS = new Set(['official_new', 'short_term', 'measured']);

export function berlinHour(ms = Date.now()) {
  const part = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms)).find((p) => p.type === 'hour');
  return Number(part.value);
}
export function inQuietHours(settings, ms = Date.now()) {
  const q = settings.quietHours; if (!q?.enabled) return false;
  const h = berlinHour(ms);
  return q.start > q.end ? h >= q.start || h < q.end : h >= q.start && h < q.end;
}

// Soll diese Änderung überhaupt gemeldet werden?
export function isNotifiable(c, settings) {
  if (c.silent) return false;
  if (c.kind === 'official_update') return false;
  if (c.kind === 'all_clear' || c.kind === 'official_end') return true;
  if (c.kind === 'colder') return levelIndex(c.level) >= 1 && levelIndex(settings.notifyMinLevel) <= 1;
  const min = levelIndex(settings.notifyMinLevel);
  if (levelIndex(c.level) >= min) return true;
  if (levelIndex(c.level) === 1 && (settings.notifyYellowHazards || []).includes(c.hazard)) return true;
  return false;
}

// Darf die Meldung während der (optionalen) Nachtruhe sofort raus?
// Orange/Rot (Standard-Schwelle), Verschiebungen des Gefahrenbeginns ab Orange, neue amtliche Warnungen,
// Kurzfrist-/Messwarnungen ab Orange und Entwarnungen von Orange/Rot gehen immer sofort raus.
export function allowedAtNight(c, settings) {
  const min = levelIndex(settings.nightMinLevel || 'orange');
  if (levelIndex(c.level) >= Math.min(min, 2)) return true;
  if (['earlier', 'official_new', 'short_term', 'measured'].includes(c.kind) && levelIndex(c.level) >= 2) return true;
  return false;
}

export function dedupeKey(locationId, c) {
  const bucket = c.start ? Math.floor(Date.parse(c.start) / (6 * H)) : 'x';
  return `${locationId}:${c.kind}:${c.hazard || '-'}:${c.warningId || bucket}:${c.level}`;
}

function isDuplicate(key, settings) {
  const last = db.lastNotification(key);
  return !!last && Date.now() - Date.parse(last.created_at) < settings.cooldownHours * H;
}

const duration = (c) => {
  if (!c.start || !c.end) return null;
  const h = Math.round((Date.parse(c.end) - Date.parse(c.start)) / H);
  return h > 0 ? `ca. ${h} h (bis ${fmtTime(c.end)})` : null;
};

// Hinweis zur Belastbarkeit: keine definitive Entwarnung oder Einsatzentscheidung auf unzureichender Datenbasis
export function certaintyNote(assessment, changes) {
  const indep = assessment.basis?.independent ?? 0;
  const forecast = changes.filter((c) => !c.kind.startsWith('official') && !['measured', 'short_term', 'all_clear'].includes(c.kind));
  if (changes.some((c) => c.kind === 'all_clear') && (indep < 3 || !assessment.complete)) {
    return 'Datenbasis eingeschränkt – keine sichere Entwarnung. Straßenzustand weiter beobachten.';
  }
  if (forecast.some((c) => levelIndex(c.level) >= 2) && (indep < 2 || forecast.some((c) => c.confidence === 'niedrig'))) {
    return `Prognose unsicher${indep < 2 ? ' (nur eine unabhängige Prognosequelle)' : ''} – vor Ort bestätigen, Einsatz nicht allein darauf stützen.`;
  }
  return null;
}

export function formatMessage(location, assessment, changes) {
  const top = changes.reduce((a, c) => (levelIndex(c.level) > levelIndex(a.level) ? c : a), changes[0]);
  const lvl = assessment.level;
  const lines = [];
  lines.push(`${EMOJI[lvl]} <b>${escapeHtml(location.name)}</b> – ${escapeHtml(LEVEL_LABEL[lvl])}`);
  for (const c of changes) {
    lines.push('');
    lines.push(`<b>${EMOJI[c.level] || ''} ${escapeHtml(c.title)}</b>`);
    if (c.start) lines.push(`Beginn: ${fmtTime(c.start)}${duration(c) ? ` · Dauer: ${duration(c)}` : ''}`);
    if (c.detail) lines.push(escapeHtml(c.detail));
    if (c.reason && c.reason !== c.detail) lines.push(`Begründung: ${escapeHtml(c.reason)}`);
    if (c.agreement) lines.push(`Modelle: ${c.agreement.detect}/${c.agreement.available} Familien (${escapeHtml(c.agreement.families.join(', '))}) · Sicherheit: ${c.confidence}${c.agreement.mosmix ? ' · MOSMIX bestätigt' : ''}`);
    if (c.delta) lines.push(`Änderung: ${escapeHtml(c.delta)}`);
  }
  const sources = new Set();
  for (const c of changes) {
    if (c.kind.startsWith('official')) sources.add('DWD-Warnungen');
    else if (c.kind === 'short_term') sources.add('DWD-Radar');
    else if (c.kind === 'measured') sources.add('DWD-Station');
    else sources.add('Modelle: ' + (assessment.families || []).map((f) => f.label).join(', '));
  }
  lines.push('');
  lines.push(`Quellen: ${escapeHtml([...sources].join(' · '))}`);
  if (!assessment.complete) lines.push(`⚠️ Datenlage unvollständig: ${escapeHtml(assessment.dataIssues.join('; '))}`);
  const note = certaintyNote(assessment, changes);
  if (note) lines.push(`⚠️ ${escapeHtml(note)}`);
  lines.push(`<a href="${config.baseUrl}/#loc-${location.id}">Dashboard öffnen</a>`);
  lines.push('<i>Entscheidungshilfe – ersetzt keine Kontrolle vor Ort.</i>');
  return { html: lines.join('\n'), title: `${location.name}: ${top.title}`, level: levelIndex(top.level) > levelIndex(lvl) ? top.level : lvl };
}

// Kurzfassung für Push: ohne Link- und Fußzeilen, Länge begrenzt (Push-Nachrichten fassen höchstens ca. 4 KB)
export function pushBody(plain) {
  return plain.split('\n').slice(1).filter((l) => l.trim() && !/^(Dashboard öffnen|Quellenstatus|Entscheidungshilfe)/.test(l.trim())).join('\n').slice(0, 900);
}

export async function deliver({ html, title, level, locationId, keys, kind, url = '/' }) {
  const plain = html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const ch = channelsConfigured();
  const ids = keys.map((k) => db.logNotification({ locationId, dedupeKey: k, level, kind, text: plain, status: 'pending' }));
  let status = 'sent'; let error = null; const used = [];
  const any = ch.push || ch.telegram || ch.ntfy;
  if (!any) status = 'no_channel';
  const add = (name, e) => { error = [error, `${name}: ${e.message}`].filter(Boolean).join('; '); };
  try { if (ch.push) { const r = await sendPushAll({ title, body: pushBody(plain), level, url, tag: locationId ? `wd-loc-${locationId}` : `wd-${kind.split(',')[0]}` }); if (r.sent) used.push('push'); if (r.errors?.length) add('push', new Error(r.errors.join('; '))); } } catch (e) { add('push', e); }
  try { if (ch.telegram) { await sendTelegram(html, { critical: level === 'red' }); used.push('telegram'); } } catch (e) { add('telegram', e); }
  try { if (ch.ntfy) { await sendNtfy(title, plain, { level, click: config.baseUrl }); used.push('ntfy'); } } catch (e) { add('ntfy', e); }
  if (any && !used.length) status = 'failed';
  for (const id of ids) db.updateNotificationStatus(id, status, used.join(','), error);
  if (status === 'failed') console.error('[notify] Versand fehlgeschlagen:', error);
  return status;
}

// Hauptfunktion: Änderungen eines Orts verarbeiten
export async function processChanges(location, assessment, changes, settings, now = Date.now()) {
  const quiet = inQuietHours(settings, now);
  const send = []; const deferred = [];
  for (const c of changes) {
    if (!isNotifiable(c, settings)) continue;
    const key = dedupeKey(location.id, c);
    if (isDuplicate(key, settings)) continue;
    if (quiet && !allowedAtNight(c, settings)) deferred.push({ c, key });
    else send.push({ c, key });
  }
  for (const { c, key } of deferred) {
    db.logNotification({ locationId: location.id, dedupeKey: key, level: c.level, kind: c.kind, text: JSON.stringify(c), status: 'deferred' });
  }
  if (!send.length) return { sent: 0, deferred: deferred.length };
  const msg = formatMessage(location, assessment, send.map((x) => x.c));
  const status = await deliver({ ...msg, url: `/#loc-${location.id}`, locationId: location.id, keys: send.map((x) => x.key), kind: send.map((x) => x.c.kind).join(',') });
  return { sent: send.length, deferred: deferred.length, status };
}

// Nach der Nachtruhe: aufgeschobene Meldungen gebündelt nachreichen (nur wenn noch aktuell)
export async function flushDeferred(settings, now = Date.now()) {
  if (inQuietHours(settings, now)) return 0;
  const rows = db.deferredNotifications();
  if (!rows.length) return 0;
  const byLoc = new Map();
  for (const r of rows) {
    db.updateNotificationStatus(r.id, 'superseded');
    let c; try { c = JSON.parse(r.text); } catch { continue; }
    if (c.end && Date.parse(c.end) < now) continue; // bereits vorbei
    if (isDuplicate(r.dedupe_key, settings)) continue;
    if (!byLoc.has(r.location_id)) byLoc.set(r.location_id, []);
    byLoc.get(r.location_id).push({ c, key: r.dedupe_key });
  }
  for (const [locId, list] of byLoc) {
    const loc = db.getLocation(locId); const a = db.latestAssessment(locId);
    if (!loc || !a) continue;
    const msg = formatMessage(loc, a, list.map((x) => ({ ...x.c, title: `(Nachtrag Nachtruhe) ${x.c.title}` })));
    await deliver({ ...msg, url: `/#loc-${locId}`, locationId: locId, keys: list.map((x) => x.key), kind: 'deferred' });
  }
  return rows.length;
}

// Systemmeldungen (Ausfall/Wiederherstellung) – immer, auch nachts
export async function notifySystem(title, text, level = 'red') {
  const html = `${level === 'red' ? '⚠️' : '✅'} <b>${escapeHtml(title)}</b>\n${escapeHtml(text)}\n<a href="${config.baseUrl}/#quellen">Quellenstatus</a>`;
  return deliver({ html, title, level, locationId: null, keys: [`system:${title}:${Math.floor(Date.now() / H)}`], kind: 'system', url: '/#quellen' });
}

export async function sendTest() {
  return deliver({ html: '🧪 <b>Testnachricht</b>\nDie Benachrichtigung der Winterdienst-Wetterzentrale funktioniert.', title: 'Testnachricht', level: 'green', locationId: null, keys: [`test:${Date.now()}`], kind: 'test' });
}
export { HAZARDS };
