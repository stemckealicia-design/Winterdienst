// Oberfläche Winterdienst: fünf Bereiche (Wetter, Prognose, Radar, Lagebild, Warnungen) und Technik im Menü.
// Gezeigt wird nur, was die Server-Bewertung liefert. Fehlende oder veraltete Daten werden sichtbar gemacht –
// niemals als Entwarnung dargestellt.
import { $, $$, esc, api, n1, fHm, fHour, fWd, fDay, dayKey, when, ago, LV, LI, glyph, badge, HZ, tip } from './js/util.js';
import { drawTimeline, hourlyTable, timelineLegend } from './js/timeline.js';
import { agreement, drawFamilies, modelTable } from './js/models.js';
import { mountRadar } from './js/radar.js';
import { vVerlauf, vQuellen, vSettings, initTech } from './js/tech.js';
import { mainHazard, otherHazards, whySentence, nowState, hourKind, wxIcon, ui, windowText, untilText, clock, dayWord, hazardTitle, KIND_TEXT } from './js/wx.js';

const S = { view: 'wetter', ov: null, sel: null, det: null, hist: null, news: null, map: null, tlMode: '48', loadedAt: 0, newsAt: 0, err: null };
const cleanup = [];
const H = 3600e3;
const MAIN = ['wetter', 'prognose', 'radar', 'lagebild', 'warnungen'];
const TECH = ['verlauf', 'quellen', 'einstellungen'];
const ALIAS = { lage: 'wetter', karte: 'radar' };
const TABS = { wetter: ['wetter', 'Wetter'], prognose: ['prognose', 'Prognose'], radar: ['radar', 'Radar'], lagebild: ['lagebild', 'Lagebild'], warnungen: ['warnungen', 'Warnungen'] };
const warnIco = ui('alert', 22);
const menuBtn = `<button class="iconbtn" type="button" data-menu aria-label="Quellen, Technik und Einstellungen">${ui('sliders', 22)}</button>`;

// Temperaturen mit echtem Minuszeichen; nahe 0 °C immer mit einer Nachkommastelle
const tC = (x, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? '–' : n1(x, d).replace('-', '−'));
const tH = (x) => (x === null || x === undefined ? '–' : tC(x, Math.abs(x) < 1 ? 1 : 0));
const act = () => (S.ov?.locations || []).filter((l) => l.active);
const selLoc = () => S.ov?.locations.find((l) => l.id === S.sel) || null;

// ------------------------------------------------------------------ Laden
async function load({ quiet = false } = {}) {
  try {
    const [ov, hist] = await Promise.all([api('/api/overview'), api('/api/history')]);
    S.ov = ov; S.hist = hist; S.err = null;
    const a = act();
    if (!a.some((l) => l.id === S.sel)) S.sel = [...a].sort((x, y) => LI(y.level) - LI(x.level))[0]?.id ?? null;
    S.det = S.sel ? await api(`/api/location/${S.sel}`) : null;
    S.map = await api('/api/map').catch(() => S.map);
    if (!S.news || Date.now() - S.newsAt > 5 * 60e3) { S.news = await api('/api/news?hours=96').then((r) => r.news).catch(() => S.news); S.newsAt = Date.now(); }
    S.loadedAt = Date.now();
  } catch (e) { S.err = e.message; }
  header();
  // Formulare und die Karte nicht beim automatischen Aktualisieren neu aufbauen
  if (!quiet || !['einstellungen', 'verlauf', 'radar'].includes(S.view)) render();
}

function standText() {
  if (S.err) return { t: S.loadedAt ? `Offline · Stand ${fHm(new Date(S.loadedAt).toISOString())}` : 'Server nicht erreichbar', bad: true };
  if (!S.ov) return { t: '', bad: false };
  const old = Date.now() - Date.parse(S.ov.generatedAt) > 20 * 60e3;
  return { t: `${old ? 'Veraltet · ' : ''}Stand ${fHm(S.ov.generatedAt)}`, bad: old };
}
function header() {
  const st = standText(); const el = $('#stand');
  el.textContent = st.t; el.classList.toggle('bad', st.bad);
  $('#demo').hidden = !S.ov?.demo;
  // Warnungen-Zähler: amtliche Warnungen der Region + eigene Gefahren ab Orange am gewählten Ort
  const w = warnCount();
  const cnt = $('.tab[data-v=warnungen] .cnt');
  if (cnt) { cnt.hidden = !w.n; cnt.textContent = w.n; cnt.className = `cnt lv lv-${w.level}`; cnt.setAttribute('aria-label', `${w.n} aktiv`); }
}

// ------------------------------------------------------------------ Navigation
function route() {
  let v = location.hash.slice(1) || 'wetter';
  v = ALIAS[v] || v;
  // Link aus einer Benachrichtigung: #loc-<id> öffnet das Wetter dieses Gebiets
  const m = v.match(/^loc-(\d+)$/);
  if (m) {
    v = 'wetter'; history.replaceState(null, '', '#wetter');
    const id = Number(m[1]);
    if (S.ov) { if (id !== S.sel && act().some((l) => l.id === id)) selectLoc(id); } else S.sel = id;
  }
  closeSheet();
  S.view = [...MAIN, ...TECH].includes(v) ? v : 'wetter';
  $$('.tab').forEach((a) => {
    const on = a.dataset.v === S.view;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  $$('.view').forEach((el) => { el.hidden = el.dataset.view !== S.view; });
  render();
  window.scrollTo({ top: 0 });
}
function selectLoc(id) {
  S.sel = id; closeSheet();
  api(`/api/location/${id}`).then((d) => { S.det = d; header(); render(); }).catch((e) => { S.err = e.message; header(); render(); });
}

function render() {
  while (cleanup.length) { try { cleanup.pop()(); } catch { /* ignorieren */ } }
  tip.hide();
  const el = $(`#v-${S.view}`);
  if (!S.ov) {
    el.innerHTML = `<div class="page">${S.err ? `<div class="alert page-alert" role="alert">${warnIco}<div><b>Server nicht erreichbar</b>${esc(S.err)} – es werden keine aktuellen Daten angezeigt. Das ist keine Entwarnung.</div></div>` : '<p class="mute" style="padding-top:40px">Lade …</p>'}</div>`;
    return;
  }
  ({ wetter: vWetter, prognose: vPrognose, radar: vRadar, lagebild: vLagebild, warnungen: vWarnungen, verlauf: vVerlauf, quellen: vQuellen, einstellungen: vSettings })[S.view]();
}

// ------------------------------------------------------------------ Bewertung je Ort und Region
function locState() {
  const loc = selLoc(); const a = S.det?.location?.id === S.sel ? S.det.assessment : null;
  const level = loc?.level || a?.level || null;
  const complete = !!(loc?.complete ?? a?.complete);
  // Keine Entwarnung ohne vollständige Daten
  const unclear = !a || !level || (level === 'green' && !complete);
  const issues = [...new Set([...(a?.dataIssues || []), ...(loc?.dataIssues || [])])];
  if (a && Date.now() - Date.parse(a.createdAt) > 45 * 60e3) issues.unshift(`Letzte Bewertung ${ago(a.createdAt)}`);
  if (S.err) issues.unshift('Server nicht erreichbar – Anzeige veraltet');
  return { loc, a, level, lv: unclear ? 'none' : level, unclear, complete, issues };
}
function region() {
  const list = act();
  const rated = list.filter((l) => l.level);
  const incomplete = list.filter((l) => !l.complete || !l.level);
  const affected = list.filter((l) => l.level && LI(l.level) >= 1).sort((a, b) => LI(b.level) - LI(a.level));
  return { list, rated, incomplete, affected };
}
function officialAll() {
  const out = []; const idx = new Map();
  for (const l of act()) {
    for (const o of l.official || []) {
      const k = `${o.event}|${o.onset}`;
      if (idx.has(k)) { idx.get(k).locs.push(l.name); continue; }
      const e = { ...o, locs: [l.name] }; idx.set(k, e); out.push(e);
    }
  }
  return out.sort((x, y) => LI(y.level) - LI(x.level));
}
function ownHazards(a) {
  if (!a) return [];
  return [
    ...(a.measured || []).filter((m) => LI(m.level) >= 1).map((m) => ({ ...m, label: HZ[m.hazard] || m.hazard, kind: 'measured' })),
    ...(a.hazards || []).filter((h) => LI(h.level) >= 1),
  ].sort((x, y) => LI(y.level) - LI(x.level));
}
function warnCount() {
  const off = officialAll(); const st = locState();
  const own = ownHazards(st.a).filter((h) => LI(h.level) >= 2);
  const all = [...off, ...own];
  return { n: all.length, level: all.reduce((m, x) => (LI(x.level) > LI(m) ? x.level : m), 'yellow') };
}
const recentChange = (locId) => (S.hist?.changes || [])
  .filter((c) => c.kind !== 'official_update' && (!locId || c.location_id === locId) && Date.now() - Date.parse(c.created_at) < 24 * H)
  .sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0] || null;

// „Donnerstagabend“, „morgen früh“, „heute Abend“
function partText(ms) {
  // Vor 5 Uhr früh: auf den Vorabend runden (vorsichtig, eindeutig)
  if (Number(fHour(ms)) < 5) ms -= (Number(fHour(ms)) + 3) * H;
  const h = Number(fHour(ms));
  const part = h < 5 ? 'nacht' : h < 10 ? 'morgen' : h < 14 ? 'mittag' : h < 18 ? 'nachmittag' : h < 22 ? 'abend' : 'nacht';
  const d = dayKey(ms);
  const cap = part === 'morgen' ? 'früh' : part[0].toUpperCase() + part.slice(1);
  if (d === dayKey(Date.now())) return `heute ${cap}`;
  if (d === dayKey(Date.now() + 86400e3)) return `morgen ${cap}`;
  return `${dayWord(ms)}${part}`;
}
const SHORT = { freezing_wet: 'Glätte', freezing_rain: 'Glatteis', hoarfrost: 'Reifglätte', snow: 'Schnee', refreeze: 'Glätte', ground_frost: 'Bodenfrost', temp_drop: 'Abkühlung', zero_crossing: 'um 0 °C', icy: 'Glätte', frost: 'Frost', thaw: 'Tauwetter' };

// ------------------------------------------------------------------ Bausteine
const placeBtn = (loc) => `<button class="placebtn" type="button" data-places aria-haspopup="dialog" aria-label="Einsatzgebiet wählen, gewählt: ${esc(loc?.name || '–')}">${loc ? glyph(loc.level || 'none') : ''}${esc(loc?.name || 'Kein Einsatzgebiet')}${ui('chevDown', 18)}</button>`;
function phead(title, sub = '') {
  return `<div class="phead"><h1>${esc(title)}</h1><div class="tools">${menuBtn}</div></div>
    <div class="psub">${placeBtn(selLoc())}${sub ? ` <span class="mute">${sub}</span>` : ''}</div>`;
}
function issueAlert(st, { inHero = false } = {}) {
  const R = region();
  const others = R.incomplete.filter((l) => l.id !== st.loc?.id);
  const issues = [...st.issues, ...(others.length ? [`${others.map((l) => l.name).join(', ')}: Bewertung unvollständig`] : [])];
  if (!issues.length) return '';
  return `<div class="alert${inHero ? '' : ' page-alert'}" role="alert">${warnIco}<div><b>Daten fehlen oder sind veraltet – keine Entwarnung ableiten</b>${esc(issues.slice(0, 3).join(' · '))}${issues.length > 3 ? ` (+${issues.length - 3})` : ''} · <a href="#quellen">Quellen prüfen</a></div></div>`;
}
function foot() {
  return `<footer class="foot">
    <p><b>Entscheidungshilfe, kein Ersatz für lokale Kontrollen.</b> Prognosen und abgeleitete Gefahren können abweichen; Messwerte stammen von der nächstgelegenen Station.</p>
    <p>Daten: Deutscher Wetterdienst (CC BY 4.0), Bright Sky, MET Norway, Open-Meteo · Karte: © OpenStreetMap-Mitwirkende (ODbL), Protomaps, MapLibre · Schrift: Inter Tight und Noto Sans (OFL)</p>
  </footer>`;
}

// Himmel je Lage: Nacht, Schnee, bedeckt, ruhig, Tag
function skyFx({ stars, moon, clouds, snow }) {
  return `<div class="skyfx" aria-hidden="true">
    ${stars ? '<svg width="100%" height="420" viewBox="0 0 390 420" preserveAspectRatio="xMidYMin slice" style="left:0;top:0"><g fill="#dbe9ff"><circle class="star" cx="38" cy="120" r="1.1"/><circle class="star" cx="92" cy="64" r=".8" style="animation-delay:1s"/><circle cx="150" cy="98" r="1" opacity=".6"/><circle class="star" cx="214" cy="52" r="1.2" style="animation-delay:2s"/><circle cx="250" cy="150" r=".8" opacity=".5"/><circle class="star" cx="352" cy="240" r="1"/><circle cx="22" cy="236" r=".9" opacity=".5"/><circle cx="178" cy="186" r=".7" opacity=".45"/><circle class="star" cx="300" cy="40" r=".9" style="animation-delay:1.6s"/><circle cx="330" cy="120" r=".7" opacity=".5"/></g></svg>' : ''}
    ${moon ? '<svg width="140" height="140" viewBox="0 0 140 140" style="right:0;top:84px"><circle cx="70" cy="70" r="66" fill="#bcd8ff" opacity=".03"/><circle cx="70" cy="70" r="50" fill="#bcd8ff" opacity=".04"/><path d="M80 44a28 28 0 1 0 18 46a24 24 0 1 1 -18 -46z" fill="#e9f1ff" opacity=".92"/></svg>' : ''}
    ${clouds ? '<svg width="100%" height="260" viewBox="0 0 390 260" preserveAspectRatio="none" style="left:0;top:0"><path d="M-20 120 Q30 70 90 92 Q130 40 200 70 Q260 30 320 72 Q380 60 420 96 L420 0 L-20 0 Z" fill="#3a4659" opacity=".55"/><path d="M-20 170 Q50 120 120 146 Q180 104 250 132 Q320 100 420 140 L420 0 L-20 0 Z" fill="#2c3748" opacity=".45"/></svg>' : ''}
    ${snow ? '<svg width="100%" height="640" viewBox="0 0 390 640" preserveAspectRatio="xMidYMin slice" style="left:0;top:0"><g fill="#fff"><circle class="flake" cx="30" cy="190" r="2.6" opacity=".55"/><circle class="flake" cx="84" cy="300" r="3.2" opacity=".4" style="animation-delay:-2s"/><circle class="flake" cx="140" cy="150" r="2.2" opacity=".5" style="animation-delay:-4s"/><circle class="flake" cx="214" cy="240" r="2.8" opacity=".35"/><circle class="flake" cx="262" cy="170" r="3.4" opacity=".45" style="animation-delay:-3s"/><circle class="flake" cx="318" cy="330" r="2.4" opacity=".5" style="animation-delay:-1s"/><circle class="flake" cx="364" cy="210" r="3" opacity=".4" style="animation-delay:-5s"/><circle class="flake" cx="54" cy="450" r="2.2" opacity=".35" style="animation-delay:-2.5s"/><circle class="flake" cx="236" cy="500" r="2.6" opacity=".3" style="animation-delay:-3.5s"/><circle class="flake" cx="350" cy="560" r="2.2" opacity=".3" style="animation-delay:-1.5s"/><circle class="flake" cx="120" cy="590" r="2.8" opacity=".3" style="animation-delay:-4.5s"/></g></svg>' : ''}
  </div>`;
}
function skyFor(ns, main) {
  if (ns.sky === 'snow') return { cls: 'sky-snow', fx: { clouds: true, snow: ns.kind !== 'ice' } };
  if (ns.sky === 'overcast') return { cls: 'sky-overcast', fx: { clouds: true } };
  if (ns.night) return main || ns.frost ? { cls: 'sky-night rim', fx: { stars: true, moon: true } } : { cls: 'sky-calm', fx: { stars: true, moon: true } };
  return { cls: ns.frost ? 'sky-dayfrost' : 'sky-day', fx: {} };
}
// Anzeigestufe: höchste aus Ortsbewertung und Hauptgefahr; unklar bleibt unklar
const shownLevel = (st, main) => (main && !st.unclear && LI(main.level) > LI(st.lv) ? main.level : st.lv);

// Belastbarkeit der Empfehlung: Messung und amtliche DWD-Warnung gelten als belastbar, sonst die Modellsicherheit
// der Hauptgefahr – begrenzt durch die Zahl unabhängiger Prognosequellen. Veraltete oder lückenhafte Daten = unklar.
function certainty(st, main) {
  const a = st.a;
  if (st.unclear || S.err || (a && Date.now() - Date.parse(a.createdAt) > 45 * 60e3)) return 'unklar';
  const indep = a?.basis?.independent ?? 0;
  const byBasis = indep >= 3 ? 'hoch' : indep === 2 ? 'mittel' : 'niedrig';
  if (!main) return byBasis;
  if (main.measured || main.kind === 'official' || main.official) return 'hoch';
  const c = main.full?.confidence || 'niedrig';
  return ['hoch', 'mittel', 'niedrig'].indexOf(c) < ['hoch', 'mittel', 'niedrig'].indexOf(byBasis) ? byBasis : c;
}

// ------------------------------------------------------------------ Bereich: Wetter
function heroHTML(st, main) {
  const { loc, a } = st;
  const cur = a?.current;
  const ns = nowState(a);
  const measured = cur?.temp !== undefined && cur?.temp !== null;
  const sky = skyFor(ns, main);
  const stand = standText();
  const R = region();
  const lv = shownLevel(st, main);

  // Gefahr: Art, Zeitfenster, Einordnung
  let title; let win; const sub = [];
  if (st.unclear && !main) {
    title = 'Keine belastbare Bewertung'; win = 'Daten unvollständig';
    sub.push('Ohne vollständige Daten gibt es keine Entwarnung. Bitte Lage vor Ort prüfen.');
  } else if (main) {
    title = main.title; win = windowText({ start: main.start, end: main.end });
    if (main.measured) sub.push('Bereits an der Messstation festgestellt.');
    const ag = main.full?.agreement;
    if (ag && main.kind !== 'official') sub.push(`${ag.detect} von ${ag.available} Modellfamilien erwarten das${main.full.confidence ? ` (Sicherheit ${main.full.confidence})` : ''}.`);
    if (main.ownWindow && main.kind !== 'measured') sub.push('Ende geschätzt.');
    if (main.official) {
      const oe = main.official.end ? Date.parse(main.official.end) : null;
      sub.push(`DWD warnt amtlich ${oe ? `bis ${untilText(main.official.end)}` : 'ohne Endzeit'}${oe && oe < Date.parse(main.end) - H ? ' – danach gilt keine Entwarnung' : ''}.`);
    } else if (main.kind === 'official') sub.push('Amtliche Warnung des DWD.');
    if (st.unclear) sub.push('Datenlage unvollständig – die Einstufung kann zu niedrig sein.');
  } else if (certainty(st, null) !== 'hoch') {
    const n = a?.basis?.independent ?? 0;
    title = 'Keine Glätte erkennbar'; win = `Bis ${partText(Date.now() + 48 * H)}`;
    sub.push(`Prognose aus ${n === 1 ? 'nur einer unabhängigen Quelle' : `${n} unabhängigen Quellen`} – keine sichere Entwarnung. Straßenzustand weiter im Blick behalten.`);
    const nx = a?.next;
    if (nx) sub.push(`Beobachten: ${nx.label || HZ[nx.hazard]} ${when(nx.start)}.`);
  } else {
    title = 'Keine Glätte erwartet'; win = `Bis ${partText(Date.now() + 48 * H)}`;
    sub.push('Verlässlich für 48 Stunden, danach unsicherer.');
    const nx = a?.next;
    if (nx) sub.push(`Beobachten: ${nx.label || HZ[nx.hazard]} ${when(nx.start)}.`);
  }

  // Basis der Einschätzung
  const b = a?.basis;
  const basis = b ? `Einschätzung aus ${b.independent} Modell${b.independent === 1 ? '' : 'en'}${(a.official || []).length ? ' und DWD' : ''}${b.rating && b.rating !== 'voll' ? ` · Datenbasis ${b.rating}` : ''}` : '';

  // Handlungsbedarf
  const startMs = main ? Date.parse(main.start) : Date.now();
  const started = main && startMs <= Date.now() + 15 * 60e3;
  const aff = R.affected.filter((l) => LI(l.level) >= Math.max(1, LI(lv) - 1));
  const where = aff.length && aff.length === R.list.length ? `Alle ${R.list.length} Einsatzgebiete`
    : aff.length ? `${aff.slice(0, 3).map((l) => l.name).join(', ')}${aff.length > 3 ? ` +${aff.length - 3}` : ''}` : '';
  const cert = certainty(st, main);
  const at = `${dayWord(startMs) ? `${dayWord(startMs)} ` : ''}ab ${clock(startMs)}`;
  const RED = {
    hoch: started ? 'Jetzt streuen' : `Einsatz ${at}`,
    mittel: started ? 'Streuen wahrscheinlich nötig' : `Einsatz ${at} wahrscheinlich`,
    niedrig: started ? 'Glätte möglich – vor Ort prüfen' : `Einsatz ${at} möglich`,
  };
  const ACT = cert === 'unklar' ? ['Lage vor Ort prüfen', 'alert'] : {
    red: [RED[cert], 'truck'],
    orange: ['Bereitschaft prüfen', 'truck'],
    yellow: ['Beobachten', 'eye'],
    green: [cert === 'hoch' ? 'Derzeit kein Einsatz nötig' : 'Kein Einsatz erkennbar', 'shield'],
    none: ['Lage vor Ort prüfen', 'alert'],
  }[lv];
  const certNote = cert === 'unklar' ? (lv === 'none' ? 'Automatische Bewertung unvollständig' : 'Daten veraltet oder lückenhaft – Einstufung unsicher')
    : lv === 'green' ? (cert === 'hoch' ? '' : 'Datenbasis eingeschränkt – keine sichere Entwarnung')
      : cert === 'niedrig' ? 'Prognose unsicher – vor Ort bestätigen' : cert === 'mittel' ? 'Prognosesicherheit mittel' : '';
  const actSub = [lv === 'green' ? `Überwachung läuft · ${R.list.length} Gebiete` : lv === 'none' ? '' : where || loc?.name || '', certNote].filter(Boolean).join(' · ');
  const chg = recentChange(loc?.id);

  return `<section class="hero ${sky.cls} lv lv-${lv}" aria-label="Aktuelle Lage ${esc(loc?.name || '')}">
    ${skyFx(sky.fx)}
    <div class="top">
      ${placeBtn(loc)}
      <div style="display:flex;align-items:center;gap:4px"><span class="stand${stand.bad ? ' bad' : ''}">${esc(stand.t)}</span>${menuBtn}</div>
    </div>
    <div class="now">
      <div class="t" role="img" aria-label="${measured ? 'Gemessene' : 'Prognostizierte'} Temperatur ${tC(ns.temp)} Grad">${tC(ns.temp)}<span class="deg">°</span></div>
      <div class="c">${esc(ns.text)}</div>
      <div class="m${measured ? '' : ' fc'}">${measured ? `Gemessen um ${esc(fHm(cur.timestamp))}${cur.station ? ` · ${esc(cur.station.replace(/\s*\(DEMO\)/, ''))}` : ''}` : 'Prognosewert – keine aktuelle Messung'}</div>
    </div>
    <div class="hz-block">
      <div class="pillrow"><span class="pill">${glyph(lv)}${lv === 'none' ? 'Unklar – keine Entwarnung' : `Stufe ${esc(LV[lv].name)}`}</span>${basis ? `<span class="basis-tag">${esc(basis)}</span>` : ''}</div>
      <h1>${esc(title)}</h1>
      <div class="win">${esc(win)}</div>
      <div class="wsub">${esc(sub.join(' '))}</div>
      ${chg ? `<div class="chg"><div><b>Neu:</b> ${esc(chg.title.replace(/^Neu:\s*/, ''))} <span>· ${esc(ago(chg.created_at))}</span></div></div>` : ''}
    </div>
    ${issueAlert(st, { inHero: true })}
    <div class="action">${ui(ACT[1], ACT[1] === 'truck' ? 34 : 28)}<div><b>${esc(ACT[0])}</b><span>${esc(actSub)}</span></div></div>
  </section>`;
}

function factsHTML(st, main) {
  const a = st.a; if (!a) return '';
  const out = otherHazards(a, main).map((h) => `<div class="fact" style="--c:var(--lv-${h.level})">${esc(h.text)}</div>`);
  for (const o of a.official || []) {
    if (main?.official && main.official.label === o.event) continue;
    if (main?.kind === 'official' && main.title.startsWith(hazardTitle({ kind: 'official', label: o.event }))) continue;
    out.push(`<div class="fact" style="--c:var(--lv-${o.level})">DWD: ${esc(hazardTitle({ kind: 'official', label: o.event }).replace(' (amtlich)', ''))} ${o.expires ? `bis ${esc(untilText(o.expires))}` : '(ohne Endzeit)'}</div>`);
  }
  const nc = a.nowcast; const rh = a.health?.radar;
  if (rh?.stale) out.push('<div class="fact" style="--c:var(--lv-orange)">Radar: keine aktuellen Daten</div>');
  else if (nc) out.push(`<div class="fact">${nc.raining ? `Radar: Niederschlag im Umkreis von ${nc.radiusKm} km` : nc.expected ? `Radar: Niederschlag in etwa ${nc.minutes} Minuten` : `Radar: trocken im Umkreis von ${nc.radiusKm} km`}</div>`);
  if (main?.hazard !== 'snow' && (a.metrics?.snow24 || 0) >= 0.5) out.push(`<div class="fact">Schnee: etwa ${n1(a.metrics.snow24)} cm in 24 Stunden</div>`);
  return out.length ? `<div class="facts">${out.slice(0, 4).join('')}</div>` : '';
}

// Stundenleiste in 3-Stunden-Schritten mit Gefahrenband
const KIND_ORDER = ['ice', 'snow', 'sleet', 'rain', 'cloud', 'cloudmoon', 'cloudsun', 'moon', 'sun'];
function windowLevelAt(a, s, e) {
  let lv = null;
  for (const w of a.windows || []) {
    const ws = Date.parse(w.start); const we = Math.max(ws + H, w.end ? Date.parse(w.end) : ws + H);
    if (ws < e && we > s && LI(w.level) >= 1 && (!lv || LI(w.level) > LI(lv))) lv = w.level;
  }
  for (const m of a.measured || []) if (s <= Date.now() && LI(m.level) >= 1 && (!lv || LI(m.level) > LI(lv))) lv = m.level;
  return lv;
}
function hoursHTML(a) {
  const rows = a?.hourly || [];
  if (!rows.length) return '<p class="empty">Keine Stundenprognose verfügbar.</p>';
  const cols = [];
  for (let i = 0; i < rows.length && cols.length < 13; i += 3) {
    const blk = rows.slice(i, i + 3); const r = rows[i]; const ms = Date.parse(r.time);
    const snow = blk.reduce((s, x) => s + (x.snow || 0), 0); const pr = blk.reduce((s, x) => s + (x.precip || 0), 0);
    const kind = blk.map((x) => hourKind(x, a.sun)).sort((p, q) => KIND_ORDER.indexOf(p) - KIND_ORDER.indexOf(q))[0];
    const lab = i === 0 ? 'Jetzt' : fHour(ms) === '00' ? fWd(ms) : fHour(ms);
    cols.push({ lab, cur: i === 0, kind, t: r.temp, amt: snow >= 0.1 ? `${n1(snow)} cm` : pr >= 0.2 ? `${n1(pr)} mm` : '', lv: windowLevelAt(a, ms, ms + 3 * H) });
  }
  cols.forEach((c, i) => { c.first = c.lv && cols[i - 1]?.lv !== c.lv; c.last = c.lv && cols[i + 1]?.lv !== c.lv; });
  const top = cols.reduce((m, c) => (c.lv && LI(c.lv) > LI(m || 'green') ? c.lv : m), null);
  return `<div class="hours" role="list">${cols.map((c) => `<div class="hr${c.cur ? ' cur' : ''}" role="listitem" aria-label="${esc(c.lab)}: ${esc(KIND_TEXT[c.kind])}, ${tH(c.t)} Grad${c.amt ? `, ${esc(c.amt)}` : ''}${c.lv ? `, Gefahr Stufe ${LV[c.lv].name}` : ''}">
      <span class="h">${esc(c.lab)}</span><span class="ic">${wxIcon(c.kind, 28)}</span><span class="tt">${tH(c.t)}°</span>
      <span class="amt">${esc(c.amt)}</span><span class="bar${c.lv ? ` lv lv-${c.lv}` : ''}${c.first ? ' first' : ''}${c.last ? ' last' : ''}"></span></div>`).join('')}</div>
    ${top ? `<div class="hlegend lv lv-${top}"><i></i>Gefahrenzeitraum (Prognose und amtlich)</div>` : ''}`;
}

// Temperaturkurve 36 h mit 0-°C-Linie, Niederschlag und Gefahrenfenster
function drawCurve(host, a, main) {
  const rows = (a?.hourly || []).slice(0, 37);
  if (rows.length < 4) { host.innerHTML = '<p class="empty">Zu wenige Prognosedaten.</p>'; return; }
  const draw = () => {
    const W = Math.max(280, Math.round(host.clientWidth)); const HT = 196; const top = 26; const bot = 166;
    const temps = rows.map((r) => r.temp ?? 0);
    const lo = Math.floor(Math.min(0, ...temps) - 1.5); const hi = Math.ceil(Math.max(0, ...temps) + 1.5);
    const t0 = Date.parse(rows[0].time); const span = Date.parse(rows[rows.length - 1].time) - t0;
    const X = (ms) => 2 + ((ms - t0) / span) * (W - 4);
    const Y = (v) => top + ((hi - v) / (hi - lo)) * (bot - top - 26);
    const pts = rows.map((r) => [X(Date.parse(r.time)), Y(r.temp ?? 0)]);
    // Glatte Kurve (Catmull-Rom → Bézier)
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i]; const p1 = pts[i]; const p2 = pts[i + 1]; const p3 = pts[i + 2] || p2;
      d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    const area = `${d} L${pts[pts.length - 1][0].toFixed(1)} ${bot} L${pts[0][0].toFixed(1)} ${bot} Z`;
    const bw = Math.max(3, (W - 4) / rows.length - 3);
    const maxP = Math.max(2, ...rows.map((r) => r.precip || 0));
    const bars = rows.map((r) => {
      const p = r.precip || 0; if (p < 0.05) return '';
      const h = Math.max(3, (p / maxP) * 46); const x = X(Date.parse(r.time)) - bw / 2; const sn = (r.snow || 0) > 0.02;
      return `<rect x="${x.toFixed(1)}" y="${(bot - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${sn ? 'var(--snow)' : 'var(--rain)'}" opacity="${sn ? '.75' : '.8'}"><title>${esc(fHm(r.time))}: ${n1(p, 1)} mm${sn ? `, davon Schnee ${n1(r.snow)} cm` : ''}</title></rect>`;
    }).join('');
    let band = '';
    if (main) {
      const s = Math.max(t0, Date.parse(main.start)); const e = Math.min(t0 + span, Date.parse(main.end));
      if (e > s) {
        const x1 = X(s); const x2 = Math.max(x1 + 14, X(e));
        band = `<rect x="${x1.toFixed(1)}" y="0" width="${(x2 - x1).toFixed(1)}" height="${bot}" rx="10" fill="var(--c)" opacity=".16"/><text x="${(x1 + 10).toFixed(1)}" y="18" fill="var(--c)" font-size="14" font-weight="650">${esc(SHORT[main.hazard] || 'Gefahr')}</text>`;
      }
    }
    const zy = Y(0);
    const ticks = rows.map((r) => Date.parse(r.time)).filter((ms, i) => i > 0 && Number(fHour(ms)) % 6 === 0)
      .map((ms) => `<text x="${X(ms).toFixed(1)}" y="${HT - 4}" text-anchor="middle" fill="var(--ink-3)" font-size="14">${fHour(ms) === '00' ? fWd(ms) : fHour(ms)}</text><line x1="${X(ms).toFixed(1)}" x2="${X(ms).toFixed(1)}" y1="${bot + 4}" y2="${bot + 9}" stroke="var(--line-2)"/>`).join('');
    host.innerHTML = `<svg width="${W}" height="${HT}" viewBox="0 0 ${W} ${HT}" role="img" aria-label="${esc(curveLabel(rows))}">
      <defs><linearGradient id="cvA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd0ff" stop-opacity=".26"/><stop offset="1" stop-color="#9fd0ff" stop-opacity="0"/></linearGradient></defs>
      ${band}${bars}
      <path d="${area}" fill="url(#cvA)"/>
      <path d="${d}" fill="none" stroke="var(--ink)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <line x1="0" x2="${W}" y1="${zy.toFixed(1)}" y2="${zy.toFixed(1)}" stroke="var(--zero)" stroke-width="1.5" stroke-dasharray="3 5" stroke-linecap="round"/>
      <rect x="${W - 48}" y="${(zy - 11).toFixed(1)}" width="46" height="22" rx="11" fill="var(--bg)" stroke="var(--zero)" stroke-opacity=".35"/>
      <text x="${W - 25}" y="${(zy + 4.5).toFixed(1)}" text-anchor="middle" fill="var(--zero)" font-size="13" font-weight="700">0 °C</text>
      <circle cx="${pts[0][0].toFixed(1)}" cy="${pts[0][1].toFixed(1)}" r="5.5" fill="var(--ink)" stroke="var(--bg)" stroke-width="2"/>
      ${ticks}
    </svg>`;
  };
  draw();
  let w = host.clientWidth;
  const ro = new ResizeObserver(() => { if (Math.abs(host.clientWidth - w) > 4) { w = host.clientWidth; draw(); } });
  ro.observe(host); host._ro = ro;
}
function curveRange(rows) {
  if (!rows.length) return '';
  let mn = rows[0]; let mx = rows[0];
  for (const r of rows) { if ((r.temp ?? 99) < (mn.temp ?? 99)) mn = r; if ((r.temp ?? -99) > (mx.temp ?? -99)) mx = r; }
  const at = (r) => `${dayWord(Date.parse(r.time)) ? `${dayWord(Date.parse(r.time))} ` : ''}${clock(Date.parse(r.time))}`;
  return `Tiefstwert ${tC(mn.temp)}° ${at(mn)} · Höchstwert ${tC(mx.temp)}° ${at(mx)}`;
}
function curveLabel(rows) {
  const below = rows.filter((r) => (r.temp ?? 1) <= 0).length;
  return `Temperaturverlauf der nächsten 36 Stunden. ${curveRange(rows)}. ${below ? `${below} von ${rows.length} Stunden bei oder unter 0 Grad.` : 'Durchgehend über 0 Grad.'}`;
}

function regionsHTML() {
  const R = region(); if (!R.list.length) return '<p class="empty">Keine aktiven Einsatzgebiete.</p>';
  const lvs = R.rated.map((l) => l.level);
  const same = lvs.length === R.list.length && R.incomplete.length === 0 && lvs.every((l) => l === lvs[0]);
  const cold = R.list.filter((l) => l.temp !== null && l.temp !== undefined).sort((x, y) => x.temp - y.temp)[0];
  const line = same ? `Alle ${R.list.length} Gebiete ${LV[lvs[0]].name}` : R.affected.length ? `${R.affected.length} von ${R.list.length} Gebieten mit Gefahr` : R.incomplete.length ? `${R.incomplete.length} von ${R.list.length} Gebieten ohne vollständige Daten` : `Alle ${R.list.length} Gebiete ohne Befund`;
  return `<div class="regline"><span class="regbars" aria-hidden="true">${R.list.map((l) => `<i class="lv lv-${l.level || 'none'}${l.complete && l.level ? '' : ' inc'}" title="${esc(l.name)}: ${esc(LV[l.level || 'none'].name)}"></i>`).join('')}</span>
    <span>${esc(line)}${cold ? ` · am kältesten ${esc(cold.name)} ${tC(cold.temp)}°` : ''}</span></div>
    <button class="linkbtn" type="button" data-places>Alle Gebiete einzeln ${ui('chevRight', 18)}</button>`;
}

function newsTeaser() {
  const g = groupNews(S.news); const live = [...g.current, ...g.future];
  const lead = live[0];
  return `<a class="teaser" href="#lagebild">${ui('news', 26)}<span style="flex:1;min-width:0"><b>${lead ? esc(lead.title) : 'Lagebild'}</b><small>${lead ? `${esc(lead.source || '')}${lead.published_at ? ` · ${esc(when(lead.published_at))}` : ''}${live.length > 1 ? ` · ${live.length - 1} weitere Meldung${live.length > 2 ? 'en' : ''}` : ''}` : 'Keine aktuellen regionalen Meldungen'}</small></span><span class="go">${ui('chevRight', 20)}</span></a>`;
}

// Herkunft der Messwerte: Station mit Entfernung; stammen Luft und Taupunkt aus verschiedenen Stationen, beide nennen
function srcNote(cur) {
  if (!cur || cur.temp === null || cur.temp === undefined || !cur.station) return '';
  const km = (m) => (m === null || m === undefined ? '' : ` (${n1(m / 1000, 0)} km)`);
  const t = cur.origin?.temp; const d = cur.origin?.dew;
  const txt = t && d && t.name !== d.name
    ? `Luft: ${t.name}${km(t.distanceM)} · Taupunkt: ${d.name}${km(d.distanceM)}`
    : `Messstation ${cur.station.replace(/\s*\(DEMO\)/, '')}${km(cur.distanceM)}`;
  return `<p class="note src-note">${esc(txt)}</p>`;
}

function vWetter() {
  const el = $('#v-wetter'); const st = locState(); const a = st.a; const main = mainHazard(a);
  const h0 = a?.hourly?.[0]; const cur = a?.current;
  const val = (n, l, k) => `<div><div class="n">${tC(n)}<span>°</span></div><div class="l">${l}</div><div class="k">${k}</div></div>`;
  const hasCur = cur?.temp !== undefined && cur?.temp !== null;
  const hasDew = hasCur && cur.dew !== undefined && cur.dew !== null;
  el.innerHTML = `<div class="weather">
    ${heroHTML(st, main)}
    <div class="side lv lv-${shownLevel(st, main)}">
      <div class="page" style="padding-top:22px">
        ${a ? `<section class="vals" aria-label="Aktuelle Werte">${val(hasCur ? cur.temp : h0?.temp, 'Luft', hasCur ? 'gemessen' : 'Prognose')}${val(hasDew ? cur.dew : h0?.dew, 'Taupunkt', hasDew ? 'gemessen' : 'Prognose')}${val(h0?.ground, 'Boden', 'berechnet')}</section>
        ${srcNote(cur)}<p class="why">${esc(whySentence(a, main))}</p>${factsHTML(st, main)}` : '<p class="empty">Noch keine Bewertung für diesen Ort – keine Entwarnung.</p>'}
        <section class="sec"><h2>Die nächsten Stunden</h2><div style="margin-top:12px">${hoursHTML(a)}</div></section>
        ${a?.hourly?.length ? `<section class="sec"><h2>Nächste 36 Stunden</h2><div class="sub">${esc(curveRange((a.hourly || []).slice(0, 37)))}</div><div class="curve" id="curve"></div></section>` : ''}
        <section class="sec"><h2>Einsatzgebiete</h2>${regionsHTML()}</section>
        <section class="sec tight">${newsTeaser()}</section>
        ${foot()}
      </div>
    </div>
  </div>`;
  const c = $('#curve', el); if (c) { drawCurve(c, a, main); cleanup.push(() => c._ro?.disconnect()); }
}

// ------------------------------------------------------------------ Bereich: Prognose
const dayIcon = (x) => (x.snow > 0.2 ? 'snow' : x.precip >= 1 ? (x.tMax <= 1 ? 'sleet' : 'rain') : x.precip >= 0.2 ? 'cloud' : 'cloudsun');
function daysHTML(a) {
  const d = a?.daily || [];
  if (!d.length) return '<p class="empty">Kein Ausblick verfügbar.</p>';
  const lo = Math.min(-4, ...d.map((x) => x.tMinLow ?? x.tMin ?? 0)); const hi = Math.max(8, ...d.map((x) => x.tMax ?? 0));
  const p = (v) => ((v - lo) / (hi - lo)) * 100;
  return `<div class="days">${d.map((x, i) => {
    const name = i === 0 ? 'Heute' : i === 1 ? 'Morgen' : fDay(x.day).split(' ')[0].replace('.', '');
    const amt = x.snow > 0.1 ? `${n1(x.snow)} cm Schnee` : x.precip >= 0.2 ? `${n1(x.precip)} mm` : '';
    return `<div class="day${i >= 3 ? ' far' : ''}" role="group" aria-label="${esc(name)}: ${tC(x.tMin)} bis ${tC(x.tMax)} Grad, Stufe ${esc(LV[x.level || 'none'].name)}${amt ? `, ${esc(amt)}` : ''}">
      <span class="d">${glyph(x.level || 'none')}${esc(name)}</span>${wxIcon(dayIcon(x), 28)}
      <span class="lo">${tH(x.tMin)}°</span>
      <span class="rng" title="${tC(x.tMin)} bis ${tC(x.tMax)} °C"><i style="left:${p(x.tMin ?? 0)}%;width:${Math.max(2, p(x.tMax ?? 0) - p(x.tMin ?? 0))}%"></i><b style="left:${p(0)}%"></b></span>
      <span class="hi">${tH(x.tMax)}°</span>
      ${amt ? `<span class="pp">${esc(amt)}</span>` : ''}</div>`;
  }).join('')}</div>`;
}
function hazardCards(a) {
  if (!a) return '<p class="empty">Keine Bewertung vorhanden – keine Entwarnung.</p>';
  const items = ownHazards(a);
  if (!items.length) return `<p class="empty">${a.complete ? 'Keine winterdienstrelevante Gefahr erkannt.' : 'Keine Gefahr erkannt – Datenlage unvollständig, daher keine Entwarnung.'}</p>`;
  return `<div class="hz-list">${items.map((h) => `<div class="hz">
    <div class="l1">${badge(h.level)}<h3>${esc(hazardTitle(h))}</h3><span class="tag${h.kind === 'measured' ? ' m' : ''}">${h.kind === 'measured' ? 'gemessen' : 'Prognose'}</span></div>
    <div class="l2">${h.kind === 'measured' ? esc(h.reason) : `${esc(windowText({ start: h.start, end: h.end }))}${h.snow ? ` · ${n1(h.snow.median24)} cm in 24 h (${n1(h.snow.min24)}–${n1(h.snow.max24)})` : ''}`}</div>
    ${h.kind !== 'measured' ? `<div class="l3">${h.agreement.detect} von ${h.agreement.available} Modellfamilien · Sicherheit ${esc(h.confidence)}${h.earliestStart && h.earliestStart !== h.start ? ` · frühestens ${esc(when(h.earliestStart))}` : ''}</div>
    <details><summary>Begründung</summary><ul>${(h.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}${h.agreement.missing?.length ? `<li>Kein Signal: ${esc(h.agreement.missing.join(', '))}</li>` : ''}${(h.notes || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
  </div>`).join('')}</div>`;
}
function vPrognose() {
  const el = $('#v-prognose'); const st = locState(); const a = st.a;
  el.innerHTML = `<div class="page wide">
    ${phead('Prognose')}
    ${issueAlert(st)}
    <div class="grid">
      <div class="c7">
        <section class="sec tight"><div class="shead"><h2>${S.tlMode === '24' ? 'Nächste 24 Stunden' : S.tlMode === 'table' ? 'Stundenwerte' : 'Nächste 48 Stunden'}</h2>
          <div class="end seg" role="group" aria-label="Darstellung">${[['24', '24 h'], ['48', '48 h'], ['table', 'Tabelle']].map(([k, t]) => `<button type="button" data-tl="${k}" class="${S.tlMode === k ? 'on' : ''}" aria-pressed="${S.tlMode === k}">${t}</button>`).join('')}</div></div>
          ${a ? (S.tlMode === 'table' ? `<div class="scroll" style="margin-top:14px">${hourlyTable(a)}</div>` : `<div id="tl" class="tl"></div>${timelineLegend(a)}`) : '<p class="empty">Noch keine Bewertung für diesen Ort.</p>'}
          <p class="note">Farbige Flächen: Gefahrenzeiträume ab Orange und amtliche Warnungen. Prognosen sind keine Messungen.</p></section>
        <section class="sec"><h2>Gefahren</h2><div class="sub">Eigene Bewertung aus Modellen und Messung</div><div style="margin-top:14px">${hazardCards(a)}</div></section>
      </div>
      <div class="c5">
        <section class="sec tight"><h2>Sieben Tage</h2><div class="sub">Ab Tag 4 deutlich unsicherer</div><div style="margin-top:8px">${daysHTML(a)}</div></section>
        <section class="sec">
          <details class="disclose"><summary>Modellvergleich <small>Übereinstimmung der Familien</small></summary><div class="in">${a ? agreement(a) : '<p class="empty">–</p>'}</div></details>
          <details class="disclose" id="famd"><summary>Temperatur je Modell <small>48 Stunden</small></summary><div class="in"><div id="fam" class="fam"></div>
            <details class="more"><summary>Alle Einzelmodelle</summary><div class="scroll">${a ? modelTable(a) : ''}</div></details></div></details>
        </section>
      </div>
    </div>
    ${foot()}
  </div>`;
  $$('[data-tl]', el).forEach((b) => b.addEventListener('click', () => { S.tlMode = b.dataset.tl; render(); }));
  const host = $('#tl', el);
  if (host && a) { drawTimeline(host, a, { hours: S.tlMode === '24' || innerWidth < 560 ? 24 : 48 }); cleanup.push(() => host._ro?.disconnect()); }
  const fd = $('#famd', el); const f = $('#fam', el);
  if (fd && f && a) {
    fd.addEventListener('toggle', () => { if (fd.open && !f.dataset.done) { f.dataset.done = '1'; drawFamilies(f, a); } });
    cleanup.push(() => f._ro?.disconnect());
  }
}

// ------------------------------------------------------------------ Bereich: Radar
function vRadar() {
  const el = $('#v-radar');
  el.innerHTML = '<div class="radar" id="radar"></div>';
  const r = mountRadar($('#radar', el), S.map, {
    locations: act(), selected: S.sel, onSelect: (id) => selectLoc(id), menuBtn,
    theme: document.documentElement.dataset.theme || 'dark', offline: !!S.err,
  });
  cleanup.push(() => r.destroy());
}

// ------------------------------------------------------------------ Bereich: Lagebild (Meldungen, ergänzend)
const newsItems = (list) => list.map((n) => `<div class="news"><time datetime="${esc(n.published_at || '')}">${n.published_at ? esc(fHm(n.published_at)) : '–'}</time>
  <div><a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>
  <div class="m">${esc(n.source || '')}${n.published_at ? ` · ${esc(when(n.published_at))}` : ''}${n.regions?.length ? ` · ${esc(n.regions.slice(0, 3).join(', '))}` : ''}</div></div></div>`).join('');
function groupNews(news) {
  const g = { current: [], future: [], past: [] }; const seen = new Set();
  for (const n of news || []) {
    if (n.cluster && seen.has(n.cluster)) continue;
    if (n.cluster) seen.add(n.cluster);
    (g[n.temporal] || g.current).push(n);
  }
  return g;
}
const offTitle = (o) => hazardTitle({ kind: 'official', label: o.event }).replace(' (amtlich)', '');
function vLagebild() {
  const el = $('#v-lagebild');
  const g = groupNews(S.news); const lead = g.current[0] || g.future[0];
  const leadCat = lead && (g.current.includes(lead) ? 'Aktuell' : 'Angekündigt');
  const off = officialAll();
  const group = (t, all) => { const list = all.filter((n) => n !== lead); return list.length ? `<div class="news-group"><h3>${t}</h3>${newsItems(list.slice(0, 10))}</div>` : ''; };
  const any = g.current.length + g.future.length + g.past.length;
  el.innerHTML = `<div class="page">
    <div class="phead"><h1>Lagebild</h1><div class="tools">${menuBtn}</div></div>
    <p class="psub">Regionale Meldungen zu Verkehr und Wetter – ergänzend, ohne Einfluss auf die Warnstufe</p>
    ${off.length ? `<section class="sec tight"><a class="summary-line lv lv-${off[0].level}" href="#warnungen">${glyph(off[0].level)}<span><b>${off.length} amtliche Warnung${off.length === 1 ? '' : 'en'} aktiv</b> · ${esc(off.slice(0, 2).map(offTitle).join(', '))}</span><span class="go">${ui('chevRight', 20)}</span></a></section>` : ''}
    <section class="sec tight">
      ${lead ? `<div class="lead"><span class="k">Wichtigste Entwicklung · ${leadCat} · ${esc(lead.source || '')}${lead.published_at ? `, ${esc(when(lead.published_at))}` : ''}</span><a href="${esc(lead.url)}" target="_blank" rel="noopener noreferrer">${esc(lead.title)}</a>${lead.summary ? `<p>${lead.ai ? 'KI-Zusammenfassung: ' : ''}${esc(lead.summary)}</p>` : ''}</div>` : `<p class="empty">${any ? 'Nichts Aktuelles – nur zurückliegende Meldungen.' : 'Keine winterdienstrelevanten Meldungen in den letzten Tagen.'}</p>`}
      ${group('Aktuell', g.current)}${group('Angekündigt', g.future)}${group('Zurückliegend', g.past)}
      <p class="note">Ergänzende Information aus öffentlichen Feeds: Überschrift, Quelle und Link zur Originalquelle. Meldungen verändern keine Warnstufe und lösen keine Benachrichtigung aus; Inhalte werden als ungeprüfte externe Daten behandelt.</p>
    </section>
    ${foot()}
  </div>`;
}

// ------------------------------------------------------------------ Bereich: Warnungen
function vWarnungen() {
  const el = $('#v-warnungen'); const st = locState(); const a = st.a;
  const off = officialAll(); const own = ownHazards(a);
  const fullOff = (o) => (a?.official || []).find((x) => x.event === o.event && x.onset === o.onset);
  const R = region();
  el.innerHTML = `<div class="page">
    <div class="phead"><h1>Warnungen</h1><div class="tools">${menuBtn}</div></div>
    ${issueAlert(st)}
    <section class="sec tight"><h2>Amtlich</h2><div class="sub">Deutscher Wetterdienst · alle Einsatzgebiete</div>
      <div class="wlist" style="margin-top:14px">${off.length ? off.map((o) => { const f = fullOff(o); return `<article class="warn lv lv-${o.level}">
        <div class="l1">${glyph(o.level)}<h3>${esc(offTitle(o))}</h3><span class="tag">amtlich</span></div>
        <div class="t">${esc(windowText({ start: o.onset, end: o.expires }))}${o.expires ? '' : ' · ohne Endzeit'}</div>
        <div class="w">${esc(o.locs.join(', '))}</div>
        ${f?.description ? `<details><summary>Warntext</summary><p class="mute" style="margin:8px 0 0">${esc(f.description)}${f.instruction ? `<br>${esc(f.instruction)}` : ''}</p></details>` : ''}
      </article>`; }).join('') : '<p class="empty">Keine aktiven amtlichen Warnungen für die Einsatzgebiete.</p>'}</div></section>
    <section class="sec"><h2>Eigene Bewertung</h2><div class="psub" style="margin-top:2px">${placeBtn(st.loc)}<span class="mute"> · Modelle und Messung</span></div>
      <div class="wlist" style="margin-top:10px">${!a ? '<p class="empty">Keine Bewertung vorhanden – keine Entwarnung.</p>' : own.length ? own.map((h) => `<article class="warn lv lv-${h.level}">
        <div class="l1">${glyph(h.level)}<h3>${esc(hazardTitle(h))}</h3><span class="tag${h.kind === 'measured' ? ' m' : ''}">${h.kind === 'measured' ? 'gemessen' : 'Prognose'}</span></div>
        ${h.kind === 'measured' ? `<div class="t">Jetzt</div><div class="w">${esc(h.reason)}</div>` : `<div class="t">${esc(windowText({ start: h.start, end: h.end }))}</div>
        <div class="w">${h.agreement.detect} von ${h.agreement.available} Modellfamilien · Sicherheit ${esc(h.confidence)}${h.snow ? ` · ${n1(h.snow.min24)}–${n1(h.snow.max24)} cm in 24 h` : ''}</div>
        <details><summary>Begründung</summary><ul>${(h.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}${(h.notes || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`}
      </article>`).join('') : `<p class="empty">${a.complete ? 'Keine winterdienstrelevante Gefahr erkannt.' : 'Keine Gefahr erkannt – Datenlage unvollständig, daher keine Entwarnung.'}</p>`}</div></section>
    <section class="sec"><h2>Alle Einsatzgebiete</h2><div class="locs" style="margin-top:8px">${locRows(R.list)}</div></section>
    ${foot()}
  </div>`;
}
function locRows(list) {
  return list.map((l) => {
    const h = (l.hazards || []).filter((x) => LI(x.level) >= 1)[0]; const o = (l.official || [])[0];
    const txt = !l.level ? 'Noch keine Bewertung' : h ? `${hazardTitle(h)} · ${when(h.start)}` : o ? `DWD: ${offTitle(o)}` : l.complete ? 'Ohne Befund' : 'Ohne Befund – Daten unvollständig';
    return `<button class="locrow${l.id === S.sel ? ' on' : ''}" type="button" data-loc="${l.id}">${glyph(l.level || 'none')}<span><b>${esc(l.name)}</b><small>${esc(txt)}</small></span><span class="tt">${l.temp === null || l.temp === undefined ? '–' : `${tC(l.temp)}°`}</span></button>`;
  }).join('');
}

// ------------------------------------------------------------------ Blätter: Ortswahl und Technik
let lastFocus = null;
function openSheet(html, label) {
  const sh = $('#sheet'); lastFocus = document.activeElement;
  $('#sheet-card').innerHTML = html; sh.hidden = false; sh.setAttribute('aria-label', label);
  sh.querySelector('button, a')?.focus({ preventScroll: true });
}
function closeSheet() {
  const sh = $('#sheet'); if (sh.hidden) return;
  sh.hidden = true; if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
}
function placesSheet() {
  openSheet(`<h2 id="sheet-title">Einsatzgebiete<button class="iconbtn" type="button" data-close aria-label="Schließen">${ui('close', 22)}</button></h2>
    <div class="locs">${locRows(act())}</div>
    <div class="menu" style="margin-top:8px"><a href="#einstellungen">${ui('gear', 22)}<span>Einsatzgebiete verwalten<small>Hinzufügen per Name, PLZ oder Koordinaten</small></span><span class="go">${ui('chevRight', 20)}</span></a></div>`, 'Einsatzgebiete');
}
function menuSheet() {
  const a = S.det?.assessment; const plan = S.ov?.plan;
  const light = document.documentElement.dataset.theme === 'light';
  openSheet(`<h2 id="sheet-title">Technik und Einstellungen<button class="iconbtn" type="button" data-close aria-label="Schließen">${ui('close', 22)}</button></h2>
    <div class="menu">
      <a href="#verlauf">${ui('history', 24)}<span>Verlauf und Rückmeldungen<small>Warnstufen, Berichte, Benachrichtigungen</small></span><span class="go">${ui('chevRight', 20)}</span></a>
      <a href="#quellen">${ui('database', 24)}<span>Datenquellen<small>Aktualität, Prüfstatus, Einschränkungen</small></span><span class="go">${ui('chevRight', 20)}</span></a>
      <a href="#einstellungen">${ui('gear', 24)}<span>Einstellungen<small>Einsatzgebiete, Benachrichtigung, Schwellen</small></span><span class="go">${ui('chevRight', 20)}</span></a>
      <button type="button" data-theme-toggle>${ui('theme', 24)}<span>Darstellung: ${light ? 'hell' : 'dunkel'}<small>Umschalten auf ${light ? 'dunkel' : 'hell'}</small></span></button>
    </div>
    <p class="menu-note">${esc(standText().t)}${a ? ` · Bewertung ${esc(ago(a.createdAt))}` : ''}${plan ? ` · ${plan.mode === 'off' ? 'Kostenloser Basisbetrieb' : plan.mode === 'noncommercial' ? 'Testbetrieb' : 'Erweiterter Betrieb'}` : ''}</p>`, 'Technik und Einstellungen');
}

// ------------------------------------------------------------------ Start
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('wd-theme', t); } catch { /* ignorieren */ }
  const m = $('meta[name=theme-color]'); if (m) m.content = t === 'light' ? '#eef2f7' : '#070d1a';
  closeSheet(); render();
}
// Technik-Bereiche: Kopf mit Zurück
const techHead = (title, sub) => `<div class="phead"><a class="iconbtn" href="#wetter" aria-label="Zurück zum Wetter">${ui('chevLeft', 24)}</a><h1>${esc(title)}</h1><div class="tools">${menuBtn}</div></div>${sub ? `<p class="psub">${sub}</p>` : ''}`;
initTech({ S, load, pageHead: techHead, warnIco });

$$('.tab').forEach((a) => {
  const [icon, label] = TABS[a.dataset.v];
  a.innerHTML = `${ui(icon, 26)}<span>${label}</span>${a.dataset.v === 'warnungen' ? '<span class="cnt" hidden></span>' : ''}`;
});
$('.tabs [data-menu]').innerHTML = ui('sliders', 22);
document.addEventListener('click', (e) => {
  if (e.target.id === 'sheet') { closeSheet(); return; }
  const t = e.target.closest('[data-menu],[data-places],[data-loc],[data-close],[data-theme-toggle]');
  if (!t) return;
  if (t.matches('[data-menu]')) menuSheet();
  else if (t.matches('[data-places]')) placesSheet();
  else if (t.matches('[data-loc]')) selectLoc(Number(t.dataset.loc));
  else if (t.matches('[data-close]')) closeSheet();
  else if (t.matches('[data-theme-toggle]')) setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
window.addEventListener('hashchange', route);
route();
load();
setInterval(() => { if (!document.hidden) load({ quiet: true }); }, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.loadedAt > 60e3) load({ quiet: true }); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
