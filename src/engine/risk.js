// Regelbasierte, nachvollziehbare Risikoengine für den Winterdienst.
//
// Ebenen (bewusst getrennt):
//   1. Messwerte (DWD-Station, Radar)            → "gemessen"
//   2. Modellprognosen (je Modellfamilie)        → "Prognose"
//   3. Abgeleitete Gefahren + Übereinstimmung    → "abgeleitet"
//   4. Amtliche Warnungen                        → "amtlich"
//
// Alle Regeln liefern eine Begründung im Klartext, damit jede Stufe nachvollziehbar ist.
import { LEVELS, levelIndex, maxLevel } from '../config.js';
import { FAMILY_LABEL } from '../sources/models.js';
import { sunSeries } from './sun.js';

export const HAZARDS = {
  snow: { label: 'Schneefall', short: 'Schnee' },
  freezing_rain: { label: 'Eisregen / gefrierender Regen', short: 'Eisregen' },
  freezing_wet: { label: 'Überfrierende Nässe', short: 'Überfr. Nässe' },
  hoarfrost: { label: 'Reifglätte', short: 'Reif' },
  ground_frost: { label: 'Bodenfrost', short: 'Bodenfrost' },
  refreeze: { label: 'Wiedergefrieren von Schmelzwasser', short: 'Wiedergefrieren' },
  temp_drop: { label: 'Rascher Temperaturabfall', short: 'Temp.-Sturz' },
  zero_crossing: { label: 'Wechsel um den Gefrierpunkt', short: '0-°C-Wechsel' },
  icy: { label: 'Glätte (amtlich)', short: 'Glätte' },
  frost: { label: 'Frost (amtlich)', short: 'Frost' },
  thaw: { label: 'Tauwetter (amtlich)', short: 'Tauwetter' },
};

const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const FZ_CODES = new Set([56, 57, 66, 67]);
const H = 3600e3;
const num = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : x);
const median = (a) => { const s = a.filter((x) => x !== null).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round = (x, d = 1) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);
const de = (x) => (x === null || x === undefined ? '–' : String(round(x)).replace('.', ','));
const down = (l) => LEVELS[Math.max(1, levelIndex(l) - 1)];
const cap = (l, c) => LEVELS[Math.min(levelIndex(l), levelIndex(c))];

// ---------------------------------------------------------------------------
// Familien-Zeitreihen: pro Modellfamilie eine nahtlose Reihe (hochaufgelöst zuerst)
// ---------------------------------------------------------------------------
const FIELDS = ['temp', 'dew', 'rh', 'precip', 'rain', 'showers', 'snow', 'snowDepth', 'code', 'prob', 'soil0', 'surf', 'fzl', 'wind', 'cloud'];

export function buildFamilySeries(modelSeries) {
  const byFamily = new Map();
  for (const s of modelSeries) {
    if (!byFamily.has(s.family)) byFamily.set(s.family, []);
    byFamily.get(s.family).push(s);
  }
  const out = [];
  for (const [family, models] of byFamily) {
    const times = [...new Set(models.flatMap((m) => m.times))].sort();
    const idx = models.map((m) => new Map(m.times.map((t, i) => [t, i])));
    const fam = { family, label: FAMILY_LABEL[family] || family, models: models.map((m) => m.model), times, usedModel: [] };
    for (const f of FIELDS) fam[f] = [];
    times.forEach((t) => {
      // erstes Modell mit Temperaturwert zu dieser Stunde
      let k = models.findIndex((m, j) => idx[j].has(t) && num(m.temp[idx[j].get(t)]) !== null);
      fam.usedModel.push(k >= 0 ? models[k].model : null);
      for (const f of FIELDS) {
        let v = null;
        if (k >= 0) {
          v = num(models[k][f]?.[idx[k].get(t)]);
          // fehlende Einzelparameter aus anderem Modell derselben Familie ergänzen
          if (v === null) for (let j = 0; j < models.length && v === null; j++) if (idx[j].has(t)) v = num(models[j][f]?.[idx[j].get(t)]);
        }
        fam[f].push(v);
      }
    });
    let last = -1; fam.temp.forEach((x, i) => { if (x !== null) last = i; });
    fam.validUntil = last >= 0 ? times[last] : null;
    fam.derivedSnow = models.some((m) => m.derivedSnow);
    fam.dependsOn = models[0].dependsOn || [];
    out.push(fam);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stündliche Gefahrenerkennung für EINE Zeitreihe
// ---------------------------------------------------------------------------
export function detectHourly(series, settings, nowMs) {
  // fehlende Parameter (z. B. MOSMIX ohne Bodentemperatur) als leere Reihen ergänzen
  const s = { ...series };
  for (const f of FIELDS) if (!Array.isArray(s[f])) s[f] = s.times.map(() => null);
  const thr = settings.frostThresholdC ?? 0.5;
  const n = s.times.length;
  const t = s.times.map((x) => Date.parse(x));
  const hits = []; // {hazard, i, intensity, reason}
  const rainLike = (i) => (num(s.rain[i]) ?? 0) + (num(s.showers[i]) ?? 0);
  const precip = (i) => num(s.precip[i]) ?? (rainLike(i) + (num(s.snow[i]) ?? 0) / 0.7);
  const ground = (i) => num(s.surf[i]) ?? num(s.soil0[i]);

  for (let i = 0; i < n; i++) {
    if (t[i] < nowMs - H) continue; // Vergangenheit nur als Vorgeschichte
    const T = num(s.temp[i]); if (T === null) continue;
    const Td = num(s.dew[i]); const RH = num(s.rh[i]); const G = ground(i);
    const P = precip(i); const R = rainLike(i); const code = num(s.code[i]);
    let S = num(s.snow[i]) ?? 0;
    if (S < 0.1 && code !== null && SNOW_CODES.has(code) && P > 0) S = Math.max(S, P * 0.7);

    // Vorgeschichte (eigene Modellwerte der vergangenen Stunden)
    let wet6 = 0; let maxT6 = -99; let maxT12 = -99; let snowBefore = 0;
    for (let j = Math.max(0, i - 12); j < i; j++) {
      const Tj = num(s.temp[j]);
      if (j >= i - 6) { wet6 += rainLike(j); if (Tj !== null) maxT6 = Math.max(maxT6, Tj); }
      if (Tj !== null) maxT12 = Math.max(maxT12, Tj);
    }
    // Schmelzphase NACH dem letzten Schneefall (Voraussetzung für Wiedergefrieren)
    let lastSnow = -1;
    for (let j = Math.max(0, i - 48); j < i; j++) { const sj = num(s.snow[j]) ?? 0; snowBefore += sj; if (sj >= 0.1) lastSnow = j; }
    let meltAfterSnow = -99;
    for (let j = Math.max(0, lastSnow + 1, i - 24); j < i; j++) { const Tj = num(s.temp[j]); if (Tj !== null) meltAfterSnow = Math.max(meltAfterSnow, Tj); }
    const depth = num(s.snowDepth[i]);

    // 1) Schneefall
    if (S >= 0.1) hits.push({ hazard: 'snow', i, amount: S, reason: `${de(S)} cm Neuschnee/h bei ${de(T)} °C` });

    // 2) Eisregen / gefrierender Regen
    if ((code !== null && FZ_CODES.has(code) && P > 0) || (R >= 0.1 && T <= 0)) {
      hits.push({ hazard: 'freezing_rain', i, reason: `Regen ${de(R)} mm/h bei Lufttemperatur ${de(T)} °C${code !== null && FZ_CODES.has(code) ? ' (Modell: gefrierender Regen)' : ''}` });
    } else if (R >= 0.1 && G !== null && G <= 0 && T <= 2) {
      hits.push({ hazard: 'freezing_rain', i, reason: `Regen ${de(R)} mm/h auf gefrorenen Boden (${de(G)} °C)` });
    }

    // 3) Überfrierende Nässe: zuvor nass bei Plusgraden, jetzt trocken und frostig
    if (P < 0.1 && wet6 >= 0.3 && maxT6 > thr && (T <= thr || (G !== null && G <= 0))) {
      hits.push({ hazard: 'freezing_wet', i, reason: `${de(wet6)} mm Regen in 6 h, danach Abkühlung auf ${de(T)} °C${G !== null ? ` (Boden ${de(G)} °C)` : ''}` });
    }

    // 4) Reifglätte: klar/feucht, Taupunkt ≤ 0, Oberfläche ≤ 0, geringe Spreizung
    const spread = Td !== null ? T - Td : null;
    const surface = G ?? T - 1.5; // ohne Bodentemperatur: nächtliche Ausstrahlung grob abgeschätzt
    if (P < 0.1 && T <= 2 && Td !== null && Td <= 0 && surface <= 0 && ((spread !== null && spread <= 1.5) || (RH !== null && RH >= 92))
      && (G === null || Td >= G - 0.5) && (num(s.wind[i]) === null || s.wind[i] < 18)) {
      hits.push({ hazard: 'hoarfrost', i, reason: `Taupunkt ${de(Td)} °C, Spreizung ${de(spread)} K, Oberfläche ≈ ${de(surface)} °C` });
    }

    // 5) Bodenfrost
    if ((G !== null && G <= 0) || (G === null && T <= thr)) {
      hits.push({ hazard: 'ground_frost', i, reason: G !== null ? `Boden/Oberfläche ${de(G)} °C` : `Luft ${de(T)} °C (keine Bodentemp.)` });
    }

    // 6) Wiedergefrieren von Schmelzwasser
    const melt = lastSnow >= 0 ? meltAfterSnow : maxT12;
    if (((depth !== null && depth >= 0.005) || snowBefore >= 1) && melt >= 1 && T <= 0 && P < 0.1 && S < 0.1) {
      hits.push({ hazard: 'refreeze', i, reason: `Schneedecke/Schmelzwasser (Tauwetter bis ${de(melt)} °C), jetzt ${de(T)} °C` });
    }

    // 7) Rascher Temperaturabfall
    if (i >= 6) {
      const T6 = num(s.temp[i - 6]);
      if (T6 !== null && T6 - T >= 5 && T <= 1) hits.push({ hazard: 'temp_drop', i, reason: `${de(T6 - T)} K Abfall in 6 h auf ${de(T)} °C` });
    }
  }

  // 8) Wechsel um den Gefrierpunkt (mit Hysterese ±0,3 K) in 24-h-Fenstern mit Niederschlag
  let state = null; let crossings = [];
  for (let i = 0; i < n; i++) {
    const T = num(s.temp[i]); if (T === null) continue;
    const st = T > 0.3 ? 1 : T < -0.3 ? -1 : state;
    if (state !== null && st !== state) crossings.push(i);
    state = st;
  }
  for (const i of crossings) {
    if (t[i] < nowMs - H) continue;
    const win = crossings.filter((j) => j >= i && t[j] - t[i] <= 24 * H);
    let p = 0; for (let j = Math.max(0, i - 6); j < Math.min(n, i + 6); j++) p += precip(j) || 0;
    if (win.length >= 2 && p >= 0.2) hits.push({ hazard: 'zero_crossing', i, reason: `${win.length} Nulldurchgänge in 24 h, ${de(p)} mm Niederschlag im Umfeld` });
  }

  return hits.map((h) => ({ ...h, time: s.times[h.i], temp: num(s.temp[h.i]) }));
}

// Zusammenhängende Stunden zu Ereignissen bündeln (Lücke ≤ 2 h)
export function toEvents(hits) {
  const by = {};
  for (const h of hits) (by[h.hazard] ||= []).push(h);
  const events = [];
  for (const [hazard, list] of Object.entries(by)) {
    list.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    let cur = null;
    for (const h of list) {
      const tm = Date.parse(h.time);
      if (cur && tm - cur.endMs <= 3 * H) {
        cur.endMs = tm; cur.hours++; cur.amount += h.amount || 0; cur.minTemp = Math.min(cur.minTemp, h.temp ?? 99);
      } else {
        if (cur) events.push(cur);
        cur = { hazard, startMs: tm, endMs: tm, hours: 1, amount: h.amount || 0, minTemp: h.temp ?? 99, reason: h.reason };
      }
    }
    if (cur) events.push(cur);
  }
  return events.map((e) => ({ ...e, start: new Date(e.startMs).toISOString(), end: new Date(e.endMs + H).toISOString() }));
}

// ---------------------------------------------------------------------------
// Stufe aus Gefahr, Vorlauf und Menge
// ---------------------------------------------------------------------------
export function baseLevel(hazard, hoursAhead, ev, settings) {
  const near = (h) => hoursAhead <= h;
  switch (hazard) {
    case 'freezing_rain': return near(12) ? 'red' : near(48) ? 'orange' : 'yellow';
    case 'snow': {
      if (near(12) && ev.amount12 >= settings.snowRedCm12h) return 'red';
      if (near(48) && (ev.amount24 >= settings.snowOrangeCm24h || (near(12) && ev.amount24 >= 0.3))) return 'orange';
      return 'yellow';
    }
    case 'freezing_wet': return near(6) ? 'red' : near(24) ? 'orange' : 'yellow';
    case 'refreeze': return near(6) ? 'red' : near(24) ? 'orange' : 'yellow';
    case 'hoarfrost': return near(24) && ev.hours >= 2 ? 'orange' : 'yellow';
    case 'ground_frost': case 'temp_drop': case 'zero_crossing': return 'yellow';
    default: return 'yellow';
  }
}

const sumSnow = (s, fromMs, hours) => {
  let a = 0;
  s.times.forEach((t, i) => { const m = Date.parse(t); if (m >= fromMs && m < fromMs + hours * H) a += num(s.snow[i]) ?? 0; });
  return a;
};

// ---------------------------------------------------------------------------
// Hauptfunktion: Bewertung eines Einsatzgebiets
// ---------------------------------------------------------------------------
export function assess({ location, modelSeries = [], mosmix = null, current = null, obsHourly = [], radar = null, warnings = [], settings, now = Date.now(), health = {}, expected = null }) {
  const horizonMs = now + 168 * H;
  const families = buildFamilySeries(modelSeries);
  const famResults = families.map((f) => ({ family: f.family, label: f.label, series: f, events: toEvents(detectHourly(f, settings, now)).filter((e) => e.startMs <= horizonMs && e.endMs >= now - H) }));
  const mosmixEvents = mosmix ? toEvents(detectHourly(mosmix, settings, now)) : [];

  // --- Gefahren über Familien hinweg zusammenführen ---
  const hazards = [];
  for (const hz of Object.keys(HAZARDS)) {
    const perFam = famResults.map((fr) => ({ fr, ev: fr.events.filter((e) => e.hazard === hz).sort((a, b) => a.startMs - b.startMs) }))
      .filter((x) => x.ev.length);
    if (!perFam.length) continue;
    // Startzeitpunkt: frühestes Ereignis je Familie, Median über Familien
    const firstStarts = perFam.map((x) => x.ev[0].startMs);
    const startMs = median(firstStarts);
    const earliestMs = Math.min(...firstStarts);
    // Verfügbare Familien = solche mit Daten bis zum Ereignisbeginn.
    // Abhängige Quellen (z. B. MOSMIX ← ICON+IFS) zählen nur, wenn keine ihrer Ursprungsfamilien verfügbar ist.
    const availAll = famResults.filter((fr) => fr.series.validUntil && Date.parse(fr.series.validUntil) >= earliestMs);
    const indep = availAll.filter((fr) => !(fr.series.dependsOn || []).some((p) => availAll.some((a) => a.family === p)));
    const detInd = perFam.filter((x) => indep.includes(x.fr));
    const dependentOnly = detInd.length === 0;
    const nDet = Math.max(detInd.length, 1);
    const nAvail = Math.max(indep.length, nDet);
    const agreement = nDet / nAvail;
    const endMs = median(perFam.map((x) => x.ev[0].endMs));

    // Mengen (Schnee) je Familie ab Gefahrenbeginn
    const amounts24 = perFam.map((x) => sumSnow(x.fr.series, x.ev[0].startMs, 24));
    const amounts12 = perFam.map((x) => sumSnow(x.fr.series, x.ev[0].startMs, 12));
    const ev = {
      amount24: median(amounts24) ?? 0, amount12: median(amounts12) ?? 0,
      hours: median(perFam.map((x) => x.ev[0].hours)) ?? 1,
    };
    const hoursAhead = Math.max(0, (startMs - now) / H);
    let level = baseLevel(hz, hoursAhead, ev, settings);
    const notes = [];
    // Abhängige Quelle allein: nur herabstufen, wenn mehrere unabhängige Modelle widersprechen.
    // Bei dünner Datenbasis (kostenloser Betrieb) bleibt die Stufe erhalten – lieber Fehlalarm als stille Entwarnung –, die Sicherheit aber niedrig.
    if (dependentOnly && indep.length >= 2) { level = down(level); notes.push('nur von abhängiger Quelle (MOSMIX) erkannt – herabgestuft'); }
    else if (dependentOnly) notes.push('nur von MOSMIX erkannt, unabhängige Quelle widerspricht – unsicher');
    else if (nDet === 1 && nAvail >= 2) { level = down(level); notes.push('nur eine Modellfamilie – herabgestuft'); }
    else if (agreement < 0.5 && nAvail >= 3) { level = down(level); notes.push('Minderheit der Modelle – herabgestuft'); }
    if (hoursAhead > 72) { level = cap(level, 'yellow'); notes.push('> 72 h voraus – nur Beobachtung'); }

    let confidence = nDet >= 3 && agreement >= 0.75 ? 'hoch' : nDet >= 2 && agreement >= 0.5 ? 'mittel' : 'niedrig';
    // Fehlende Modelle dürfen keine hohe Sicherheit vortäuschen
    if (dependentOnly) confidence = 'niedrig';
    if (nAvail < 2) { confidence = 'niedrig'; notes.push('nur eine unabhängige Prognosequelle verfügbar – keine Bestätigung möglich'); }
    else if (nAvail < 3 && confidence === 'hoch') confidence = 'mittel';
    const mosmixAgrees = mosmixEvents.some((e) => e.hazard === hz && Math.abs(e.startMs - startMs) <= 12 * H);
    hazards.push({
      hazard: hz, label: HAZARDS[hz].label, level, kind: 'forecast',
      start: new Date(startMs).toISOString(), earliestStart: new Date(earliestMs).toISOString(),
      end: endMs ? new Date(endMs).toISOString() : null,
      hoursAhead: round(hoursAhead, 1),
      agreement: { detect: nDet, available: nAvail, families: perFam.map((x) => x.fr.label), missing: indep.filter((a) => !perFam.some((p) => p.fr === a)).map((a) => a.label), dependentOnly, mosmix: mosmixAgrees },
      confidence,
      snow: hz === 'snow' ? { median24: round(ev.amount24), min24: round(Math.min(...amounts24)), max24: round(Math.max(...amounts24)), median12: round(ev.amount12) } : undefined,
      reason: perFam[0].ev[0].reason,
      reasons: perFam.map((x) => `${x.fr.label}: ${x.ev[0].reason}`),
      notes,
    });
  }

  // --- Gemessene Lage (Station) + Radar-Nowcast ---
  const measured = [];
  if (current && current.temp !== null && current.temp !== undefined) {
    const T = current.temp; const p60 = current.precip60 ?? 0; const cond = current.condition;
    const recent = obsHourly.filter((o) => Date.parse(o.time) >= now - 6 * H);
    const wet6 = recent.reduce((a, o) => a + (o.precip || 0), 0);
    const maxT6 = Math.max(-99, ...recent.map((o) => o.temp ?? -99));
    if (cond === 'snow' || (cond === 'sleet' && T <= 1)) measured.push({ hazard: 'snow', level: 'red', reason: `Station ${current.station}: ${cond === 'snow' ? 'Schneefall' : 'Schneeregen'} bei ${de(T)} °C` });
    if ((cond === 'rain' || p60 > 0.1) && cond !== 'snow' && T <= 0) measured.push({ hazard: 'freezing_rain', level: 'red', reason: `Station ${current.station}: Niederschlag (${de(p60)} mm/h) bei ${de(T)} °C` });
    if (p60 < 0.1 && wet6 >= 0.3 && maxT6 > 0.5 && T <= 0.5) measured.push({ hazard: 'freezing_wet', level: 'red', reason: `Station ${current.station}: ${de(wet6)} mm in 6 h, jetzt ${de(T)} °C` });
    if (T <= 1 && current.dew !== null && current.dew <= 0 && T - current.dew <= 1 && p60 < 0.1) measured.push({ hazard: 'hoarfrost', level: 'orange', reason: `Station ${current.station}: ${de(T)} °C, Taupunkt ${de(current.dew)} °C` });
  }
  let nowcast = null;
  if (radar?.frames?.length) {
    const future = radar.frames.filter((f) => Date.parse(f.time) >= now - 10 * 60e3 && Date.parse(f.time) <= now + (settings.nowcastMinutes || 120) * 60e3);
    const atPoint = (f) => (f.atPointMm5 ?? 0) >= 0.03 || f.meanMm5 >= 0.02;
    const first = future.find(atPoint);
    const isRaining = radar.frames.filter((f) => Math.abs(Date.parse(f.time) - now) <= 10 * 60e3).some(atPoint);
    const Tref = current?.temp ?? null;
    nowcast = {
      expected: !!first, raining: isRaining, firstTime: first?.time || null,
      minutes: first ? Math.max(0, Math.round((Date.parse(first.time) - now) / 60e3)) : null,
      maxMmPerH: round(Math.max(0, ...future.map((f) => f.maxMm5 * 12)), 1),
      radiusKm: radar.radiusKm, tempRef: Tref,
    };
    if (first && Tref !== null && Tref <= 1.5) {
      const lvl = Tref <= 0.5 ? 'red' : 'orange';
      measured.push({ hazard: 'nowcast', level: lvl, reason: `Radar: Niederschlag ${nowcast.minutes <= 5 ? 'jetzt' : `in ca. ${nowcast.minutes} min`} (Umkreis ${radar.radiusKm} km) bei gemessenen ${de(Tref)} °C`, start: first.time });
    }
  }

  // --- Amtliche Warnungen ---
  const official = warnings.filter((w) => w.winter).map((w) => {
    let level = w.level;
    const hrs = (Date.parse(w.onset) - now) / H;
    if (hrs > 48) level = cap(level, 'yellow');
    return { ...w, level };
  });

  // --- Datenlage: fehlende/veraltete Quellen ---
  const dataIssues = [];
  if (!families.length) dataIssues.push('Keine Modellprognosen verfügbar');
  for (const [src, h] of Object.entries(health)) {
    const msg = `${h?.label || src}: ${h?.lastSuccess ? 'veraltet' : 'noch nie erfolgreich'}`;
    if (h?.stale && !dataIssues.includes(msg)) dataIssues.push(msg);
  }
  // Vollständig = amtliche Warnungen aktuell UND die primäre Prognosequelle (health.models) aktuell.
  // Wie belastbar die Prognose ist, beschreibt separat `basis` (Anzahl unabhängiger Familien).
  const complete = families.length >= 1 && !health.warnings?.stale && !health.models?.stale;

  const level = maxLevel('green', ...hazards.map((h) => h.level), ...measured.map((m) => m.level), ...official.map((w) => w.level));
  const relevant = [...hazards.filter((h) => levelIndex(h.level) >= 1), ...official.map((w) => ({ hazard: w.hazard, label: w.event, level: w.level, start: w.onset, kind: 'official' }))]
    .filter((h) => Date.parse(h.start) >= now - 3 * H || h.kind === 'official')
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const next = relevant.find((h) => Date.parse(h.end || h.start) >= now) || null;
  const dangerStart = [...hazards.filter((h) => levelIndex(h.level) >= 2).map((h) => h.start), ...official.filter((w) => levelIndex(w.level) >= 2).map((w) => w.onset), ...measured.filter((m) => levelIndex(m.level) >= 2).map((m) => m.start || new Date(now).toISOString())]
    .sort()[0] || null;

  // Datenbasis transparent machen: wie viele unabhängige Prognosefamilien stehen tatsächlich zur Verfügung?
  const famIndep = famResults.filter((fr) => !(fr.series.dependsOn || []).some((p) => famResults.some((a) => a.family === p)));
  const basis = {
    independent: famIndep.length,
    families: famResults.map((f) => ({ family: f.family, label: f.label, dependent: famIndep.every((x) => x !== f) })),
    expected: expected || null,
    missing: (expected || []).filter((e) => !famResults.some((f) => f.family === e)),
    rating: famIndep.length >= 3 ? 'voll' : famIndep.length === 2 ? 'eingeschränkt' : famIndep.length === 1 ? 'stark eingeschränkt' : 'keine Prognose',
  };
  // Einschränkung der Betriebsart, kein Datenausfall: wird als Datenbasis angezeigt, nicht als „Daten fehlen“
  const limits = [];
  if (famIndep.length < 2 && families.length) limits.push(`Nur ${famIndep.length} unabhängige Prognosequelle – kein Modellvergleich möglich`);
  // Kritische Zeitfenster (≥ Orange) für die Zeitachse
  const windows = [
    ...hazards.filter((h) => levelIndex(h.level) >= 2).map((h) => ({ hazard: h.hazard, label: h.label, level: h.level, start: h.start, end: h.end || new Date(Date.parse(h.start) + H).toISOString(), kind: 'forecast' })),
    ...official.filter((w) => levelIndex(w.level) >= 2).map((w) => ({ hazard: w.hazard, label: w.event, level: w.level, start: w.onset, end: w.expires, kind: 'official' })),
  ];
  return {
    locationId: location.id, locationName: location.name,
    basis, windows,
    sun: sunSeries(now, 2, location.lat, location.lon),
    createdAt: new Date(now).toISOString(),
    level, complete, dataIssues, limits,
    hazards: hazards.sort((a, b) => levelIndex(b.level) - levelIndex(a.level) || Date.parse(a.start) - Date.parse(b.start)),
    measured, nowcast, official,
    next, dangerStart,
    metrics: keyMetrics(families, now),
    hourly: consensusHourly(families, mosmix, famResults, now),
    daily: dailyOutlook(families, now, hazards, official),
    models: modelTable(modelSeries, settings, now),
    families: famResults.map((f) => ({ family: f.family, label: f.label, models: f.series.models, validUntil: f.series.validUntil })),
    current, mosmixStation: mosmix?.station || null,
    summary: summarize(level, hazards, measured, official, complete),
  };
}

// Kennzahlen für Änderungsvergleich (Median über Familien, nächste 48 h)
function keyMetrics(families, now) {
  const per = families.map((f) => {
    let minT = null; let snow48 = 0; let precip48 = 0; let snow24 = 0;
    f.times.forEach((t, i) => {
      const m = Date.parse(t); if (m < now || m > now + 48 * H) return;
      const T = num(f.temp[i]); if (T !== null) minT = minT === null ? T : Math.min(minT, T);
      snow48 += num(f.snow[i]) ?? 0; precip48 += num(f.precip[i]) ?? 0; if (m <= now + 24 * H) snow24 += num(f.snow[i]) ?? 0;
    });
    return { minT, snow48, precip48, snow24 };
  });
  return {
    minTemp48: round(median(per.map((p) => p.minT))), snow48: round(median(per.map((p) => p.snow48))),
    snow24: round(median(per.map((p) => p.snow24))), precip48: round(median(per.map((p) => p.precip48))),
  };
}

// Stündliche Konsensreihe 48 h (Median + Spannweite über Familien)
function consensusHourly(families, mosmix, famResults, now) {
  const start = Math.floor(now / H) * H;
  const rows = [];
  for (let k = 0; k < 48; k++) {
    const ms = start + k * H; const iso = new Date(ms).toISOString();
    const vals = families.map((f) => { const i = f.times.indexOf(iso); return i < 0 ? null : { f, i }; }).filter(Boolean);
    const g = (fld) => vals.map(({ f, i }) => num(f[fld][i]));
    const temps = g('temp').filter((x) => x !== null);
    const hz = new Set();
    for (const fr of famResults) for (const e of fr.events) if (e.startMs <= ms && e.endMs >= ms) hz.add(e.hazard);
    const mi = mosmix ? mosmix.times.indexOf(iso) : -1;
    rows.push({
      time: iso,
      temp: round(median(temps)), tempMin: temps.length ? round(Math.min(...temps)) : null, tempMax: temps.length ? round(Math.max(...temps)) : null,
      dew: round(median(g('dew'))), ground: round(median(vals.map(({ f, i }) => num(f.surf[i]) ?? num(f.soil0[i])))),
      precip: round(median(g('precip')), 2), snow: round(median(g('snow')), 2), prob: round(median(g('prob')), 0),
      fzl: round(median(g('fzl')), -1),
      perFamily: Object.fromEntries(vals.map(({ f, i }) => [f.family, num(f.temp[i])])),
      mosmixTemp: mi >= 0 ? num(mosmix.temp[mi]) : null,
      hazards: [...hz],
      n: temps.length,
    });
  }
  return rows;
}

// Sieben-Tage-Ausblick (lokale Tage Europe/Berlin)
const dayKey = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(ms));
function dailyOutlook(families, now, hazards, official) {
  const days = new Map();
  for (const f of families) {
    f.times.forEach((t, i) => {
      const ms = Date.parse(t); if (ms < now - 2 * H) return;
      const d = dayKey(ms); if (!days.has(d)) days.set(d, new Map());
      const fam = days.get(d); if (!fam.has(f.family)) fam.set(f.family, { min: null, max: null, precip: 0, snow: 0 });
      const a = fam.get(f.family); const T = num(f.temp[i]);
      if (T !== null) { a.min = a.min === null ? T : Math.min(a.min, T); a.max = a.max === null ? T : Math.max(a.max, T); }
      a.precip += num(f.precip[i]) ?? 0; a.snow += num(f.snow[i]) ?? 0;
    });
  }
  return [...days.entries()].sort().slice(0, 7).map(([day, fam]) => {
    const v = [...fam.values()];
    const hz = hazards.filter((h) => dayKey(Date.parse(h.start)) === day || (h.end && dayKey(Date.parse(h.start)) < day && dayKey(Date.parse(h.end)) >= day));
    const off = official.filter((w) => dayKey(Date.parse(w.onset)) <= day && (!w.expires || dayKey(Date.parse(w.expires)) >= day));
    const mins = v.map((x) => x.min).filter((x) => x !== null);
    return {
      day, families: v.length,
      tMin: round(median(mins)), tMinLow: mins.length ? round(Math.min(...mins)) : null,
      tMax: round(median(v.map((x) => x.max))),
      precip: round(median(v.map((x) => x.precip))), snow: round(median(v.map((x) => x.snow))),
      snowMax: round(Math.max(0, ...v.map((x) => x.snow))),
      level: maxLevel('green', ...hz.map((h) => h.level), ...off.map((w) => w.level)),
      hazards: [...new Set([...hz.map((h) => h.hazard), ...off.map((w) => w.hazard)])],
    };
  });
}

// Vergleichstabelle der Einzelmodelle (48 h)
function modelTable(modelSeries, settings, now) {
  return modelSeries.map((s) => {
    let minT = null; let maxT = null; let precip = 0; let snow = 0; let hours = 0;
    s.times.forEach((t, i) => {
      const m = Date.parse(t); if (m < now || m > now + 48 * H) return;
      const T = num(s.temp[i]); if (T === null) return;
      hours++; minT = minT === null ? T : Math.min(minT, T); maxT = maxT === null ? T : Math.max(maxT, T);
      precip += num(s.precip[i]) ?? 0; snow += num(s.snow[i]) ?? 0;
    });
    const ev = toEvents(detectHourly(s, settings, now)).filter((e) => e.startMs <= now + 48 * H);
    const first = {};
    for (const e of ev) if (!first[e.hazard] || e.startMs < first[e.hazard]) first[e.hazard] = e.startMs;
    return {
      model: s.model, label: s.label, provider: s.provider, family: s.family, res: s.res, note: s.note || null,
      hours, minT: round(minT), maxT: round(maxT), precip: round(precip), snow: s.derivedSnow ? null : round(snow),
      hazards: Object.entries(first).map(([h, ms]) => ({ hazard: h, start: new Date(ms).toISOString() })),
      validUntil: s.validUntil,
    };
  });
}

const fmtTime = (iso) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function summarize(level, hazards, measured, official, complete) {
  const parts = [];
  for (const m of measured) parts.push(`Gemessen: ${m.reason}`);
  for (const w of official) parts.push(`DWD: ${w.event} ab ${fmtTime(w.onset)}`);
  for (const h of hazards.filter((x) => levelIndex(x.level) >= 1).slice(0, 3)) {
    parts.push(`${h.label} ab ${fmtTime(h.start)} (${h.agreement.detect}/${h.agreement.available} Modellfamilien, Sicherheit ${h.confidence})`);
  }
  if (!parts.length) parts.push('Kein winterdienstrelevantes Risiko in den nächsten 7 Tagen erkannt.');
  if (!complete) parts.push('ACHTUNG: Datenlage unvollständig – Bewertung eingeschränkt.');
  return parts.join(' · ');
}

export { fmtTime };
