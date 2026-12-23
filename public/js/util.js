// Gemeinsame Hilfsfunktionen: Formatierung, API, Stufen, Symbole.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'Europe/Berlin';
const dtf = (o) => new Intl.DateTimeFormat('de-DE', { timeZone: TZ, ...o });
const F = {
  hm: dtf({ hour: '2-digit', minute: '2-digit' }),
  wdhm: dtf({ weekday: 'short', hour: '2-digit', minute: '2-digit' }),
  dmhm: dtf({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
  h: dtf({ hour: '2-digit', hourCycle: 'h23' }),
  wd: dtf({ weekday: 'short' }),
  wdd: dtf({ weekday: 'short', day: '2-digit', month: '2-digit' }),
  ymd: dtf({ year: 'numeric', month: '2-digit', day: '2-digit' }),
};
export const fHm = (iso) => (iso ? F.hm.format(new Date(iso)) : '–');
export const fWdHm = (iso) => (iso ? F.wdhm.format(new Date(iso)).replace(',', '') : '–');
export const fDmHm = (iso) => (iso ? F.dmhm.format(new Date(iso)).replace(',', '') : '–');
export const fHour = (ms) => F.h.format(new Date(ms)).replace(/\D/g, '');
export const fWd = (ms) => F.wd.format(new Date(ms)).replace('.', '');
export const fDay = (d) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${d}T12:00:00Z`)).replace(',', '');
export const dayKey = (ms) => F.ymd.format(new Date(ms));
export const isToday = (iso) => dayKey(Date.parse(iso)) === dayKey(Date.now());
// „heute 03:00“, „morgen 03:00“ oder „Mi 03:00“
export function when(iso) {
  if (!iso) return '–';
  const ms = Date.parse(iso); const d = dayKey(ms);
  if (d === dayKey(Date.now())) return `heute ${fHm(iso)}`;
  if (d === dayKey(Date.now() + 86400e3)) return `morgen ${fHm(iso)}`;
  if (d === dayKey(Date.now() - 86400e3)) return `gestern ${fHm(iso)}`;
  return fWdHm(iso);
}
export function inRel(iso) {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (Math.abs(m) < 2) return 'jetzt';
  const a = Math.abs(m); const t = a < 60 ? `${a} min` : a < 48 * 60 ? `${Math.round(a / 60)} h` : `${Math.round(a / 1440)} Tagen`;
  return m > 0 ? `in ${t}` : `seit ${t}`;
}
export function ago(iso) {
  if (!iso) return 'nie';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'gerade eben'; if (m < 60) return `vor ${m} min`; if (m < 1440) return `vor ${Math.round(m / 60)} h`; return `vor ${Math.round(m / 1440)} d`;
}
export const n1 = (x, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? '–' : Number(x).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: 0 }));
export const deg = (x) => (x === null || x === undefined ? '–' : `${n1(x)} °C`);

export const LEVELS = ['green', 'yellow', 'orange', 'red'];
export const LI = (l) => Math.max(0, LEVELS.indexOf(l));
export const LV = {
  green: { name: 'Grün', what: 'Kein relevantes Risiko erkannt', need: 'Nein – kein Handlungsbedarf erkannt' },
  yellow: { name: 'Gelb', what: 'Beobachten', need: 'Beobachten – noch kein Einsatz absehbar' },
  orange: { name: 'Orange', what: 'Bereitschaft prüfen', need: 'Bereitschaft prüfen' },
  red: { name: 'Rot', what: 'Akute Gefahr – Einsatzentscheidung', need: 'Ja – Einsatzentscheidung erforderlich' },
  none: { name: 'Unklar', what: 'Keine belastbare Bewertung', need: 'Unklar – Datenlage reicht nicht für eine Entwarnung' },
};
// Formen zusätzlich zur Farbe (farbfehlsichtig lesbar): Kreis, Quadrat, Dreieck, Achteck
export function glyph(level, cls = 'glyph') {
  const l = LEVELS.includes(level) ? level : 'none';
  const P = {
    green: '<circle cx="12" cy="12" r="10" fill="var(--c)"/><path d="M7.5 12.4l3 3 6-6.6" stroke="var(--on)" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    yellow: '<rect x="2.5" y="2.5" width="19" height="19" rx="4" fill="var(--c)"/><circle cx="12" cy="12" r="3.2" fill="var(--on)"/>',
    orange: '<path d="M12 1.8 23 21.6H1z" fill="var(--c)" stroke="var(--c)" stroke-width="1.4" stroke-linejoin="round"/><path d="M12 8.6v6.2" stroke="var(--on)" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="18.2" r="1.4" fill="var(--on)"/>',
    red: '<path d="M8 1.5h8l6.5 6.5v8L16 22.5H8L1.5 16V8z" fill="var(--c)"/><path d="M12 6.5v7.5" stroke="var(--on)" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="17.6" r="1.6" fill="var(--on)"/>',
    none: '<circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--c)" stroke-width="2.2" stroke-dasharray="3.5 3"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.6" stroke="var(--c)" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="12" cy="17" r="1.2" fill="var(--c)"/>',
  };
  return `<svg class="${cls} lv lv-${l}" viewBox="0 0 24 24" aria-hidden="true">${P[l]}</svg>`;
}
export const badge = (level, text) => `<span class="badge lv lv-${LEVELS.includes(level) ? level : 'none'}">${glyph(level)}${esc(text ?? LV[level || 'none']?.name ?? level)}</span>`;

export const HZ = {
  snow: 'Schneefall', freezing_rain: 'Eisregen', freezing_wet: 'Überfrierende Nässe', hoarfrost: 'Reifglätte', ground_frost: 'Bodenfrost',
  refreeze: 'Wiedergefrieren', temp_drop: 'Temperatursturz', zero_crossing: 'Wechsel um 0 °C', icy: 'Glätte (amtlich)', frost: 'Frost (amtlich)',
  thaw: 'Tauwetter (amtlich)', nowcast: 'Niederschlag in Kürze (Radar)', other: 'Sonstige',
};
export const KIND = {
  new: 'Neu', phase_change: 'Phasenwechsel', escalation: 'Verschärfung', earlier: 'Früher', more_snow: 'Mehr Schnee', colder: 'Kälter',
  all_clear: 'Entwarnung', all_clear_unconfirmed: 'Entwarnung (unbestätigt)', measured: 'Gemessen', short_term: 'Kurzfristig',
  official_new: 'Amtlich neu', official_update: 'Amtlich geändert', official_end: 'Amtlich beendet',
};
export const FAM = { dwd: 'DWD ICON', ecmwf: 'ECMWF', noaa: 'NOAA GFS', meteofrance: 'Météo-France', ukmo: 'UK Met Office', mosmix: 'DWD MOSMIX' };
export const COND = { dry: 'trocken', rain: 'Regen', snow: 'Schneefall', sleet: 'Schneeregen', fog: 'Nebel', hail: 'Hagel', thunderstorm: 'Gewitter' };

export const adminToken = () => { try { return localStorage.getItem('wd-admin-token') || ''; } catch { return ''; } };
export async function api(path, opts = {}) {
  const headers = { ...(opts.body ? { 'Content-Type': 'application/json' } : {}) };
  if (path.startsWith('/api/admin/')) headers.Authorization = `Bearer ${adminToken()}`;
  const r = await fetch(path, { ...opts, headers, cache: 'no-store' });
  if (r.status === 204) return null;
  if (/text\/csv|octet-stream/.test(r.headers.get('content-type') || '')) { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

// Tooltip (eine Instanz, fixiert am Zeiger, bleibt im Fenster)
export const tip = {
  show(html, x, y) {
    const t = $('#tip'); t.innerHTML = html; t.hidden = false;
    const w = t.offsetWidth; const h = t.offsetHeight;
    let left = x + 16; if (left + w > window.innerWidth - 8) left = x - w - 16; if (left < 8) left = 8;
    let top = y - h / 2; top = Math.max(8, Math.min(window.innerHeight - h - 8, top));
    t.style.left = `${left}px`; t.style.top = `${top}px`;
  },
  hide() { $('#tip').hidden = true; },
};
export const cssVar = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim();
