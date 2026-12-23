// Wetterlogik für die Oberfläche: Zustand je Stunde, Gefahrenfenster, verständliche Texte und Wettersymbole.
// Hier wird nichts bewertet – nur die Bewertung des Servers in Sprache und Bild übersetzt.
import { esc, n1, fHm, dayKey, LI, HZ } from './util.js';

const H = 3600e3;
const TZ = 'Europe/Berlin';
const wdLong = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, weekday: 'long' });
const hourOnly = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });
const minOnly = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, minute: '2-digit' });

// ---------------------------------------------------------------- Zeit in Alltagssprache
export function dayWord(ms) {
  const d = dayKey(ms);
  if (d === dayKey(Date.now())) return '';
  if (d === dayKey(Date.now() + 86400e3)) return 'Morgen';
  if (d === dayKey(Date.now() - 86400e3)) return 'Gestern';
  return wdLong.format(new Date(ms));
}
// „12 Uhr“ bzw. „12:30“
export function clock(ms) {
  const m = minOnly.format(new Date(ms)).padStart(2, '0');
  return m === '00' ? `${hourOnly.format(new Date(ms)).replace(/\D/g, '')} Uhr` : fHm(new Date(ms).toISOString());
}
// „Jetzt – 12 Uhr“, „Morgen 09:30 – 17:30“, „Ab Mittwoch 03 Uhr“
export function windowText(w) {
  if (!w) return '';
  const now = Date.now();
  const s = Date.parse(w.start); const e = w.end ? Date.parse(w.end) : null;
  const startTxt = s <= now + 10 * 60e3 ? 'Jetzt' : `${dayWord(s)} ${fHm(new Date(s).toISOString())}`.trim();
  if (!e || e <= s) return s <= now + 10 * 60e3 ? 'Jetzt' : `Ab ${startTxt}`;
  const sameDay = dayKey(s) === dayKey(e) || s <= now + 10 * 60e3 ? dayKey(e) === dayKey(Math.max(s, now)) : false;
  const endFmt = startTxt === 'Jetzt' ? clock(e) : fHm(new Date(e).toISOString());
  const endTxt = sameDay ? endFmt : `${dayWord(e) || 'heute'} ${endFmt}`;
  return `${startTxt} – ${endTxt}`;
}
export const untilText = (iso) => { const e = Date.parse(iso); return `${dayWord(e) ? `${dayWord(e)} ` : ''}${clock(e)}`; };

// ---------------------------------------------------------------- Gefahren
const TITLE = {
  freezing_wet: 'Glätte durch überfrierende Nässe', freezing_rain: 'Glatteis durch gefrierenden Regen', hoarfrost: 'Reifglätte',
  snow: 'Schneefall', refreeze: 'Glätte durch Wiedergefrieren', ground_frost: 'Bodenfrost', temp_drop: 'Rascher Temperaturabfall',
  zero_crossing: 'Wechsel um den Gefrierpunkt', icy: 'Glätte', frost: 'Frost', thaw: 'Tauwetter', nowcast: 'Niederschlag in Kürze',
};
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s-])([a-zäöü])/g, (m, a, b) => a + b.toUpperCase());
export const hazardTitle = (h) => (h.kind === 'official' ? `${titleCase(h.label)} (amtlich)` : TITLE[h.hazard] || h.label || HZ[h.hazard] || 'Gefahr');

// Hauptgefahr und ihr zusammenhängendes Zeitfenster (eigene Bewertung zuerst, amtlich als Rückfall)
export function mainHazard(a) {
  if (!a) return null;
  const measured = (a.measured || []).filter((m) => LI(m.level) >= 1).sort((x, y) => LI(y.level) - LI(x.level));
  const own = (a.windows || []).filter((w) => w.kind !== 'official' && LI(w.level) >= 1);
  const off = (a.windows || []).filter((w) => w.kind === 'official' && LI(w.level) >= 1);
  const pool = own.length ? own : off;
  const top = [...pool].sort((x, y) => LI(y.level) - LI(x.level) || Date.parse(x.start) - Date.parse(y.start))[0] || null;
  const m = measured[0];
  if (!top && !m) return null;
  // Fenster: alle Fenster gleicher Art ab Gelb, die zeitlich an die Hauptgefahr anschließen
  let s = top ? Date.parse(top.start) : Date.now(); let e = top?.end ? Date.parse(top.end) : s;
  if (top) {
    let grew = true;
    while (grew) {
      grew = false;
      for (const w of pool) {
        const ws = Date.parse(w.start); const we = w.end ? Date.parse(w.end) : ws;
        if (ws <= e + H && we >= s - H && (ws < s || we > e)) { s = Math.min(s, ws); e = Math.max(e, we); grew = true; }
      }
    }
    if (e === s) e = s + H; // punktuelle Gefahr: eine Stunde
  }
  const useMeasured = m && (!top || LI(m.level) >= LI(top.level));
  const head = useMeasured ? { ...m, kind: 'measured', label: HZ[m.hazard] || m.hazard } : top;
  const full = (a.hazards || []).find((h) => h.hazard === head.hazard) || null;
  const official = off.filter((w) => Date.parse(w.start) <= e && (!w.end || Date.parse(w.end) >= s - H)).sort((x, y) => LI(y.level) - LI(x.level))[0] || null;
  return {
    hazard: head.hazard, level: [head, ...(top ? [top] : [])].reduce((lv, x) => (LI(x.level) > LI(lv) ? x.level : lv), 'green'),
    kind: head.kind, title: hazardTitle(head), measured: !!useMeasured, measuredReason: useMeasured ? m.reason : null,
    start: new Date(useMeasured ? Math.min(Date.now(), s) : s).toISOString(), end: new Date(e).toISOString(), full, official,
    ownWindow: own.length > 0,
  };
}

// Weitere Gefahren als kurze Zeilen („Reifglätte bis 12 Uhr“)
export function otherHazards(a, main, max = 2) {
  const seen = new Set([main?.hazard]);
  const out = [];
  for (const h of [...(a?.hazards || [])].sort((x, y) => LI(y.level) - LI(x.level))) {
    if (seen.has(h.hazard) || LI(h.level) < 1) continue; seen.add(h.hazard);
    const e = h.end ? Date.parse(h.end) : null; const s = Date.parse(h.start);
    const t = e && e - Date.now() > 5 * 86400e3 ? 'in den nächsten Tagen' : e && e > s ? `bis ${untilText(h.end)}` : s > Date.now() + 30 * 60e3 ? `ab ${untilText(h.start)}` : '';
    out.push({ level: h.level, text: `${TITLE[h.hazard] || h.label}${t ? ` ${t}` : ''}` });
    if (out.length >= max) break;
  }
  return out;
}

// Ein Satz Begründung in Alltagssprache (Werte aus der Bewertung)
export function whySentence(a, main) {
  const h0 = a?.hourly?.[0] || {}; const g = h0.ground; const t = a?.current?.temp ?? h0.temp;
  const f = (x) => `${n1(x).replace('-', '−')}\u00a0°C`;
  if (!main) {
    const mn = a?.metrics?.minTemp48; const p = a?.metrics?.precip48;
    if (mn === undefined || mn === null) return 'Keine Glätte- oder Schneesignale in den verfügbaren Prognosen.';
    return mn > 1 ? `Es bleibt frostfrei: tiefster Wert in 48 Stunden ${f(mn)}${p > 0.5 ? `, ${n1(p)} mm Niederschlag` : ', kaum Niederschlag'}.`
      : `Kalt, aber ohne Glättesignal: tiefster Wert ${f(mn)}${p > 0.5 ? `, ${n1(p)} mm Niederschlag` : ', trocken'}.`;
  }
  const snow = main.full?.snow;
  switch (main.hazard) {
    case 'freezing_wet': return `Feuchte Fahrbahnen frieren an${g !== undefined && g !== null ? ` – der Boden liegt bei ${f(g)}` : ''}.`;
    case 'freezing_rain': return 'Regen fällt auf gefrorenen Boden und bildet sofort Glatteis.';
    case 'hoarfrost': return 'Die Luft ist fast gesättigt – auf kalten Flächen bildet sich Reif.';
    case 'snow': return `Schnee bei ${t !== undefined && t !== null ? f(t) : 'Temperaturen um 0\u00a0°C'}${snow ? `, rund ${n1(snow.median24, 0)} cm in 24 Stunden (${n1(snow.min24, 0)}–${n1(snow.max24, 0)} cm)` : ''}.`;
    case 'refreeze': return 'Schmelzwasser friert bei sinkenden Temperaturen wieder.';
    case 'ground_frost': return `Der Boden kühlt unter 0\u00a0°C ab${g !== undefined && g !== null ? ` (${f(g)})` : ''} – Nässe kann überfrieren.`;
    case 'temp_drop': return 'Die Temperatur fällt rasch – nasse Flächen können plötzlich gefrieren.';
    case 'zero_crossing': return 'Die Temperatur pendelt um den Gefrierpunkt – Tauen und Gefrieren wechseln sich ab.';
    default: return main.official?.label ? `Amtliche Warnung des DWD: ${titleCase(main.official.label)}.` : 'Die Bewertung zeigt ein winterdienstrelevantes Signal.';
  }
}

// ---------------------------------------------------------------- Zustand je Stunde (Symbolwahl)
export function isNight(ms, sun) {
  for (const s of sun || []) { if (ms >= Date.parse(s.sunrise) && ms <= Date.parse(s.sunset)) return false; }
  return true;
}
// Liefert eine Symbolart aus Niederschlag, Wahrscheinlichkeit und Temperatur (keine Bewölkungsdaten vorhanden)
export function hourKind(r, sun) {
  const ms = Date.parse(r.time); const night = isNight(ms, sun);
  if ((r.hazards || []).includes('freezing_rain')) return 'ice';
  if ((r.snow || 0) >= 0.05) return 'snow';
  if ((r.precip || 0) >= 0.1) return (r.temp ?? 5) <= 0.5 ? 'sleet' : 'rain';
  if ((r.prob || 0) >= 55) return 'cloud';
  if ((r.prob || 0) >= 30) return night ? 'cloudmoon' : 'cloudsun';
  return night ? 'moon' : 'sun';
}
export const KIND_TEXT = { ice: 'Gefrierender Regen', snow: 'Schneefall', sleet: 'Schneeregen', rain: 'Regen', cloud: 'Bedeckt', cloudmoon: 'Wolkig', cloudsun: 'Wolkig', moon: 'Klar', sun: 'Sonnig' };

// Lage jetzt: Text und Himmel für die Atmosphäre
export function nowState(a) {
  const cur = a?.current; const h0 = a?.hourly?.[0];
  const temp = cur?.temp ?? h0?.temp ?? null;
  let kind = h0 ? hourKind(h0, a.sun) : 'moon';
  const nc = a?.nowcast;
  if (cur?.condition && cur.condition !== 'dry') kind = { rain: 'rain', snow: 'snow', sleet: 'sleet', fog: 'cloud', hail: 'rain', thunderstorm: 'rain' }[cur.condition] || kind;
  else if (nc?.raining) kind = (temp ?? 5) <= 0.5 ? 'snow' : 'rain';
  if ((a?.measured || []).some((m) => m.hazard === 'freezing_rain')) kind = 'ice';
  const night = isNight(Date.now(), a?.sun);
  const sky = ['snow', 'sleet', 'ice'].includes(kind) ? 'snow' : ['rain', 'cloud'].includes(kind) ? 'overcast' : night ? 'night' : 'day';
  const frost = temp !== null && temp <= 0.5;
  let text = cur?.condition === 'fog' ? 'Nebel' : KIND_TEXT[kind];
  if (kind === 'moon' || kind === 'sun') text = night ? 'Klar' : 'Sonnig';
  if (cur?.condition === 'dry' && ['rain', 'snow', 'sleet', 'ice'].includes(kind) === false && kind === 'cloud') text = 'Bedeckt, trocken';
  if (frost && !['snow', 'sleet', 'ice'].includes(kind)) text += ' und frostig';
  return { temp, kind, sky, night, frost, text };
}

// ---------------------------------------------------------------- Wettersymbole (eine Familie, gefüllt, 24er Raster)
const ICON = {
  sun: '<circle cx="12" cy="12" r="4.6" fill="var(--sun)"/><path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M5.4 18.6l1.5-1.5M17.1 6.9l1.5-1.5" stroke="var(--sun)" stroke-width="1.8" stroke-linecap="round"/>',
  moon: '<path d="M19.2 14.6A7.6 7.6 0 0 1 9.4 4.8a7.6 7.6 0 1 0 9.8 9.8z" fill="var(--moon)"/>',
  cloud: '<path d="M7 19h10.6a4.1 4.1 0 0 0 .4-8.2 6.1 6.1 0 0 0-11.8 1.6A3.3 3.3 0 0 0 7 19z" fill="var(--cloud)"/>',
  cloudmoon: '<path d="M14.8 8.6A5.4 5.4 0 0 1 9 3.2a5.4 5.4 0 1 0 5.8 5.4z" fill="var(--moon)" transform="translate(5 0)"/><path d="M6.4 20h9.8a3.7 3.7 0 0 0 .4-7.4 5.6 5.6 0 0 0-10.8 1.4A3 3 0 0 0 6.4 20z" fill="var(--cloud)"/>',
  cloudsun: '<circle cx="15.5" cy="8" r="3.6" fill="var(--sun)"/><path d="M15.5 1.8v1.4M21.7 8h-1.4M20 3.5l-1 1" stroke="var(--sun)" stroke-width="1.6" stroke-linecap="round"/><path d="M6.4 20h9.8a3.7 3.7 0 0 0 .4-7.4 5.6 5.6 0 0 0-10.8 1.4A3 3 0 0 0 6.4 20z" fill="var(--cloud)"/>',
  rain: '<path d="M7 14h10.6a3.7 3.7 0 0 0 .4-7.4 5.7 5.7 0 0 0-11 1.4A3 3 0 0 0 7 14z" fill="var(--cloud)"/><path d="M8.5 17l-1 2.6M12.5 17l-1 2.6M16.5 17l-1 2.6" stroke="var(--rain)" stroke-width="1.9" stroke-linecap="round"/>',
  snow: '<path d="M7 14h10.6a3.7 3.7 0 0 0 .4-7.4 5.7 5.7 0 0 0-11 1.4A3 3 0 0 0 7 14z" fill="var(--cloud)"/><g fill="var(--snow)"><circle cx="8" cy="17.6" r="1.35"/><circle cx="12" cy="16.9" r="1.35"/><circle cx="16" cy="17.6" r="1.35"/><circle cx="10" cy="21" r="1.35"/><circle cx="14" cy="21" r="1.35"/></g>',
  sleet: '<path d="M7 14h10.6a3.7 3.7 0 0 0 .4-7.4 5.7 5.7 0 0 0-11 1.4A3 3 0 0 0 7 14z" fill="var(--cloud)"/><path d="M8.5 17l-1 2.6M15.5 17l-1 2.6" stroke="var(--rain)" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="18.6" r="1.4" fill="var(--snow)"/>',
  ice: '<path d="M7 13.5h10.6a3.7 3.7 0 0 0 .4-7.4 5.7 5.7 0 0 0-11 1.4A3 3 0 0 0 7 13.5z" fill="var(--cloud)"/><path d="M9 16.4l-.8 2M15 16.4l-.8 2" stroke="var(--rain)" stroke-width="1.8" stroke-linecap="round"/><path d="M4 21.6h16" stroke="var(--ice)" stroke-width="2" stroke-linecap="round"/>',
};
export const wxIcon = (kind, size = 28, label = '') => `<svg class="wx" width="${size}" height="${size}" viewBox="0 0 24 24" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>${ICON[kind] || ICON.cloud}</svg>`;

// Bedienelemente (Linien-Symbole)
const UI = {
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  chevDown: '<path d="M6 9l6 6 6-6"/>', chevRight: '<path d="M9 6l6 6-6 6"/>', chevLeft: '<path d="M15 6l-6 6 6 6"/>',
  wetter: '<circle cx="9" cy="8" r="3"/><path d="M9 2v1M3 8h1M4.8 3.8l.7.7M13.2 3.8l-.7.7"/><path d="M9 20h9a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.3A2.9 2.9 0 0 0 9 20z" fill="var(--nav-bg)"/>',
  prognose: '<path d="M3 17c3-1 4-8 7-8s3 6 6 6 3-4 5-5"/><path d="M3 21h18" opacity=".6"/>',
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-6"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  lagebild: '<path d="M5 4h11v16H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1z"/><path d="M16 8h3v10a2 2 0 0 1-2 2M8 8h5M8 12h5"/>',
  warnungen: '<path d="M12 3.5l9 16H3z"/><path d="M12 10v4M12 17v.01"/>',
  truck: '<path d="M9 17V8h11v9M20 11h4l3 3.5V17h-7"/><circle cx="12" cy="18" r="2"/><circle cx="23" cy="18" r="2"/><path d="M5 10v.01M3 13v.01M6 14v.01M2 17v.01M5 18v.01" stroke-width="2.4"/>',
  shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  alert: '<path d="M12 3.5l9 16H3z"/><path d="M12 10v4M12 17v.01"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5" opacity=".7"/>',
  play: '<path d="M8 5l11 7-11 7z" fill="currentColor" stroke="none"/>', pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  theme: '<path d="M21 14.5A8.5 8.5 0 0 1 9.5 3a8.5 8.5 0 1 0 11.5 11.5z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>', news: '<path d="M5 4h11v16H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1z"/><path d="M16 8h3v10a2 2 0 0 1-2 2M8 8h5M8 12h5M8 16h3"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>',
};
export const ui = (name, size = 24, extra = '') => `<svg class="ui" width="${size}" height="${size}" viewBox="${name === 'truck' ? '0 0 30 24' : '0 0 24 24'}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${UI[name] || ''}</svg>`;
