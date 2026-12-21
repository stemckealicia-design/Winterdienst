// Erkennung relevanter Prognoseänderungen zwischen zwei Bewertungen eines Einsatzgebiets.
// Grundsatz: Eine Entwarnung wird nur bei vollständiger, aktueller Datenlage ausgesprochen.
import { levelIndex } from '../config.js';
import { HAZARDS, fmtTime } from './risk.js';

const H = 3600e3;
const dec = (x) => String(x ?? '–').replace('.', ',');
const lvlName = { green: 'Grün', yellow: 'Gelb', orange: 'Orange', red: 'Rot' };

function precipAt(assessment, iso) {
  const row = assessment?.hourly?.find((r) => r.time === iso);
  return row ? { precip: row.precip ?? 0, snow: row.snow ?? 0, temp: row.temp } : null;
}

export function detectChanges(prev, curr, settings) {
  const changes = [];
  const now = Date.parse(curr.createdAt) || Date.now();
  const prevHz = new Map((prev?.hazards || []).filter((h) => levelIndex(h.level) >= 1).map((h) => [h.hazard, h]));
  const currHz = new Map((curr.hazards || []).filter((h) => levelIndex(h.level) >= 1).map((h) => [h.hazard, h]));

  for (const [hz, h] of currHz) {
    const p = prevHz.get(hz);
    const base = { hazard: hz, level: h.level, start: h.start, end: h.end, confidence: h.confidence, agreement: h.agreement, reason: h.reason };
    if (!p) {
      // Wechsel Regen → Schnee/Eisregen: vorher an diesem Zeitpunkt Regen prognostiziert?
      const before = precipAt(prev, h.start.slice(0, 13) + ':00:00.000Z');
      const phase = (hz === 'snow' || hz === 'freezing_rain') && before && before.precip >= 0.1 && before.snow < 0.1;
      changes.push({
        ...base, kind: phase ? 'phase_change' : 'new',
        title: phase ? `Wechsel von Regen zu ${HAZARDS[hz].label}` : `Neu: ${HAZARDS[hz].label}`,
        detail: `Beginn ${fmtTime(h.start)}${h.snow ? `, ca. ${dec(h.snow.median24)} cm in 24 h (${dec(h.snow.min24)}–${dec(h.snow.max24)})` : ''}`,
        delta: prev ? 'In der vorherigen Prognose nicht enthalten.' : 'Erstbewertung.',
      });
      continue;
    }
    if (levelIndex(h.level) > levelIndex(p.level)) {
      changes.push({ ...base, kind: 'escalation', title: `Verschärfung: ${HAZARDS[hz].label}`, detail: `Beginn ${fmtTime(h.start)}`, delta: `Stufe ${lvlName[p.level]} → ${lvlName[h.level]}.` });
    }
    const shift = (Date.parse(p.start) - Date.parse(h.start)) / H;
    if (shift >= settings.earlierStartHours && Date.parse(h.start) > now - H) {
      changes.push({ ...base, kind: 'earlier', title: `Früherer Beginn: ${HAZARDS[hz].label}`, detail: `jetzt ab ${fmtTime(h.start)}`, delta: `Um ${Math.round(shift)} h vorgezogen (vorher ${fmtTime(p.start)}).` });
    }
    if (hz === 'snow' && h.snow && p.snow) {
      const inc = h.snow.median24 - p.snow.median24;
      if (inc >= settings.snowIncreaseCm && inc >= 0.3 * Math.max(p.snow.median24, 1)) {
        changes.push({ ...base, kind: 'more_snow', title: 'Zunehmende Schneefallmengen', detail: `ca. ${dec(h.snow.median24)} cm in 24 h ab ${fmtTime(h.start)}`, delta: `+${inc.toFixed(1).replace('.', ',')} cm gegenüber vorher (${dec(p.snow.median24)} cm).` });
      }
    }
  }

  // Entwarnung (nur bei vollständiger Datenlage in beiden Bewertungen)
  for (const [hz, p] of prevHz) {
    if (levelIndex(p.level) < 2) continue;
    const h = currHz.get(hz);
    if (h && levelIndex(h.level) >= 2) continue;
    const ended = Date.parse(p.end || p.start) < now;
    const reliable = curr.complete && (curr.families?.length || 0) >= (prev.families?.length || 0) - 1;
    changes.push({
      hazard: hz, level: h ? h.level : 'green', kind: reliable ? 'all_clear' : 'all_clear_unconfirmed',
      title: `${ended ? 'Beendet' : 'Entwarnung'}: ${HAZARDS[hz].label}`,
      detail: h ? `herabgestuft auf ${lvlName[h.level]}` : 'in der aktuellen Prognose nicht mehr enthalten',
      delta: `Vorher ${lvlName[p.level]} ab ${fmtTime(p.start)}.`,
      silent: !reliable || ended,
    });
  }

  // Sinkende Temperaturen
  const pm = prev?.metrics; const cm = curr.metrics;
  if (pm && cm && pm.minTemp48 !== null && cm.minTemp48 !== null && pm.minTemp48 - cm.minTemp48 >= settings.tempDropK && cm.minTemp48 <= 2) {
    changes.push({ kind: 'colder', hazard: 'ground_frost', level: cm.minTemp48 <= 0 ? 'yellow' : 'green', title: 'Kältere Prognose', detail: `Tiefstwert 48 h: ${dec(cm.minTemp48)} °C`, delta: `${(pm.minTemp48 - cm.minTemp48).toFixed(1).replace('.', ',')} K kälter als vorherige Prognose (${dec(pm.minTemp48)} °C).` });
  }

  // Gemessene Lage / Radar-Nowcast
  const prevMeasured = new Set((prev?.measured || []).map((m) => m.hazard));
  for (const m of curr.measured || []) {
    if (prevMeasured.has(m.hazard)) continue;
    changes.push({
      kind: m.hazard === 'nowcast' ? 'short_term' : 'measured', hazard: m.hazard === 'nowcast' ? 'nowcast' : m.hazard, level: m.level, start: m.start || curr.createdAt,
      title: m.hazard === 'nowcast' ? 'Kurzfristige Glättegefahr (Radar)' : `Gemessen: ${HAZARDS[m.hazard]?.label || m.hazard}`,
      detail: m.reason, delta: 'Aktuelle Beobachtung.',
    });
  }

  // Amtliche Warnungen
  const prevIds = new Map((prev?.official || []).map((w) => [w.id, w]));
  const currIds = new Map((curr.official || []).map((w) => [w.id, w]));
  for (const [id, w] of currIds) {
    if (prevIds.has(id)) continue;
    // DWD ersetzt Warnungen bei Aktualisierung durch neue IDs → als Aktualisierung werten
    const replaced = [...prevIds.values()].find((p) => p.hazard === w.hazard && !currIds.has(p.id));
    if (replaced) {
      if (levelIndex(w.level) > levelIndex(replaced.level)) changes.push({ kind: 'official_new', hazard: w.hazard, level: w.level, start: w.onset, end: w.expires, title: `Amtliche Warnung verschärft: ${w.event}`, detail: w.headline, delta: `Vorher: ${replaced.event} (${lvlName[replaced.level]}).`, warningId: id });
      else changes.push({ kind: 'official_update', hazard: w.hazard, level: w.level, start: w.onset, end: w.expires, title: `Amtliche Warnung aktualisiert: ${w.event}`, detail: w.headline, delta: `Gültig ${fmtTime(w.onset)} – ${w.expires ? fmtTime(w.expires) : 'offen'}.`, warningId: id, silent: true });
      continue;
    }
    changes.push({ kind: 'official_new', hazard: w.hazard, level: w.level, start: w.onset, end: w.expires, title: `Neue amtliche Warnung: ${w.event}`, detail: w.headline, delta: `DWD, gültig ${fmtTime(w.onset)} – ${w.expires ? fmtTime(w.expires) : 'offen'}.`, warningId: id });
  }
  if (curr.warningsFresh !== false) {
    for (const [id, w] of prevIds) {
      if (currIds.has(id) || [...currIds.values()].some((c) => c.hazard === w.hazard)) continue;
      changes.push({ kind: 'official_end', hazard: w.hazard, level: 'green', title: `Amtliche Warnung aufgehoben/abgelaufen: ${w.event}`, detail: w.headline, delta: 'Nicht mehr in den aktuellen DWD-Warnungen.', warningId: id, silent: levelIndex(w.level) < 2 });
    }
  }

  return changes;
}
