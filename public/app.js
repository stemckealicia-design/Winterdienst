// Wetterzentrale Winterdienst – Oberfläche ohne Framework und ohne externe Ressourcen.
import { $, $$, esc, api, n1, deg, fHm, fWdHm, fDmHm, fDay, when, inRel, ago, LV, LI, LEVELS, glyph, badge, HZ, KIND, COND, adminToken, tip } from './js/util.js';
import { mountSky, skyState } from './js/sky.js';
import { drawTimeline, timelineLegend, hourlyTable } from './js/timeline.js';
import { agreement, drawFamilies, modelTable } from './js/models.js';
import { mountMap } from './js/map.js';

const S = { view: 'lage', ov: null, sel: null, det: null, hist: null, news: null, map: null, tlMode: '48', loadedAt: 0, newsAt: 0, err: null };
const cleanup = [];
const VIEWS = ['lage', 'prognose', 'karte', 'lagebild', 'verlauf', 'quellen', 'einstellungen'];
const warnIco = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18v.5"/></svg>';
const H = 3600e3;

// ------------------------------------------------------------------ Laden
async function load({ quiet = false } = {}) {
  try {
    const [ov, hist] = await Promise.all([api('/api/overview'), api('/api/history')]);
    S.ov = ov; S.hist = hist; S.err = null;
    const act = ov.locations.filter((l) => l.active);
    if (!act.some((l) => l.id === S.sel)) {
      // Standard: Ort mit der höchsten Stufe, sonst der erste
      S.sel = [...act].sort((a, b) => LI(b.level) - LI(a.level))[0]?.id ?? null;
    }
    S.det = S.sel ? await api(`/api/location/${S.sel}`) : null;
    S.map = await api('/api/map').catch(() => S.map);
    if (!S.news || Date.now() - S.newsAt > 5 * 60e3) { S.news = await api('/api/news?hours=96').then((r) => r.news).catch(() => S.news); S.newsAt = Date.now(); }
    S.loadedAt = Date.now();
  } catch (e) { S.err = e.message; }
  header();
  // Formulare nicht beim automatischen Aktualisieren überschreiben
  if (!quiet || !['einstellungen', 'verlauf'].includes(S.view)) render();
}

function header() {
  const f = $('#fresh');
  if (S.err) { f.className = 'fresh bad'; f.innerHTML = '<i></i><span>Server nicht erreichbar – Anzeige veraltet</span>'; return; }
  const ov = S.ov; if (!ov) return;
  const act = ov.locations.filter((l) => l.active);
  const incomplete = act.some((l) => !l.complete || !l.level);
  f.className = `fresh${incomplete ? ' bad' : ''}`;
  f.innerHTML = `<i></i><span>${incomplete ? 'Datenlage eingeschränkt · ' : ''}Stand ${fHm(ov.generatedAt)}</span>`;
  $('#demo').hidden = !ov.demo;
}

// ------------------------------------------------------------------ Navigation
function route() {
  const v = location.hash.slice(1) || 'lage';
  if (v === 'mehr') { $('#sheet').hidden = false; return; }
  $('#sheet').hidden = true;
  S.view = VIEWS.includes(v) ? v : 'lage';
  $$('[data-v]').forEach((a) => {
    const on = a.dataset.v === S.view || (a.dataset.v === 'mehr' && ['verlauf', 'quellen', 'einstellungen'].includes(S.view));
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  $$('.view').forEach((el) => { el.hidden = el.dataset.view !== S.view; });
  render();
  window.scrollTo({ top: 0 });
}
function selectLoc(id) {
  S.sel = id;
  api(`/api/location/${id}`).then((d) => { S.det = d; render(); }).catch((e) => { S.err = e.message; header(); });
}

function render() {
  while (cleanup.length) { try { cleanup.pop()(); } catch { /* ignorieren */ } }
  tip.hide();
  const el = $(`#v-${S.view}`);
  if (!S.ov) {
    el.innerHTML = `<div class="wrap sec">${S.err ? `<div class="alert page-alert">${warnIco}<div><b>Server nicht erreichbar</b>${esc(S.err)} – es werden keine aktuellen Daten angezeigt. Das ist keine Entwarnung.</div></div>` : '<p class="mute">Lade …</p>'}</div>`;
    return;
  }
  ({ lage: vLage, prognose: vPrognose, karte: vKarte, lagebild: vLagebild, verlauf: vVerlauf, quellen: vQuellen, einstellungen: vSettings })[S.view]();
}

// ------------------------------------------------------------------ Regionale Lage (Antworten auf die fünf Fragen)
function region() {
  const act = S.ov.locations.filter((l) => l.active);
  const rated = act.filter((l) => l.level);
  const incomplete = act.filter((l) => !l.complete || !l.level);
  const level = rated.length ? rated.reduce((m, l) => (LI(l.level) > LI(m) ? l.level : m), 'green') : null;
  // Keine Entwarnung bei unvollständiger Datenlage
  const unclear = !level || (level === 'green' && incomplete.length > 0);
  const lvKey = unclear ? 'none' : level;
  const t = (l) => Date.parse(l.dangerStart || l.next?.start || 8.64e15);
  const affected = act.filter((l) => l.level && LI(l.level) >= 1).sort((a, b) => LI(b.level) - LI(a.level) || t(a) - t(b));
  const starts = act.filter((l) => l.dangerStart).sort((a, b) => Date.parse(a.dangerStart) - Date.parse(b.dangerStart));
  const nexts = act.filter((l) => l.next).sort((a, b) => Date.parse(a.next.start) - Date.parse(b.next.start));
  return { act, level, lvKey, unclear, incomplete, affected, start: starts[0] || null, next: nexts[0] || null, worst: affected[0] || null };
}

const QSHORT = { Handlungsbedarf: 'Handeln?', 'Ab wann': 'Ab wann?', Wo: 'Wo?', Warum: 'Warum?', Veränderung: 'Neu' };
function answers(R) {
  const q = [];
  // 1 Handlungsbedarf?
  const sub = R.unclear ? 'Mindestens ein Einsatzgebiet ohne vollständige Daten.'
    : { red: 'Akute oder unmittelbar bevorstehende Glätte.', orange: 'Gefahr zeichnet sich ab – Personal und Streumittel einplanen.', yellow: 'Entwicklung verfolgen, die Prognose kann sich verschärfen.', green: 'Automatische Überwachung läuft weiter.' }[R.level];
  q.push(['Handlungsbedarf', `<b>${esc(LV[R.lvKey].need)}</b><span class="sub">${esc(sub)}</span>`]);
  // 2 Ab wann?
  if (R.start) {
    const l = R.start;
    const lbl = l.hazards?.find((h) => LI(h.level) >= 2)?.label || l.official?.find((o) => LI(o.level) >= 2)?.event;
    q.push(['Ab wann', `<b>${esc(when(l.dangerStart))}</b><span class="sub">${esc(inRel(l.dangerStart))}${lbl ? ` · ${esc(lbl)}` : ''} · ${esc(l.name)}</span>`]);
  } else if (R.next) {
    q.push(['Ab wann', `<b>Keine Gefahr ab Orange</b><span class="sub">beobachten: ${esc(R.next.next.label || HZ[R.next.next.hazard] || '')} ${esc(when(R.next.next.start))}</span>`]);
  } else q.push(['Ab wann', R.unclear ? '<b>Nicht bestimmbar</b><span class="sub">Datenlage unvollständig</span>' : '<b>Keine Gefahr erkannt</b><span class="sub">in den nächsten Tagen</span>']);
  // 3 Wo?
  if (R.affected.length) {
    const parts = R.affected.slice(0, 4).map((l) => `<b>${esc(l.name)}</b>`);
    const rest = R.act.length - R.affected.length;
    q.push(['Wo', `${parts.join(', ')}${R.affected.length > 4 ? ` +${R.affected.length - 4}` : ''}<span class="sub">${rest > 0 ? `übrige ${rest} ohne Befund` : 'alle Einsatzgebiete betroffen'}</span>`]);
  } else q.push(['Wo', R.act.length ? `<b>Kein Einsatzgebiet betroffen</b><span class="sub">${R.act.length} überwacht</span>` : '<b>Keine aktiven Einsatzgebiete</b>']);
  // 4 Warum?
  if (R.worst) {
    const h = R.worst.hazards?.[0]; const o = R.worst.official?.[0];
    const a = S.det?.location?.id === R.worst.id ? S.det.assessment : null;
    const full = a?.hazards?.find((x) => x.hazard === h?.hazard);
    if (o && (!h || LI(o.level) >= LI(h.level))) q.push(['Warum', `<b>DWD-Warnung: ${esc(o.event)}</b><span class="sub">${esc(when(o.onset))} bis ${esc(o.expires ? when(o.expires) : 'offen')} · amtlich</span>`]);
    else if (h) q.push(['Warum', `<b>${esc(h.label || HZ[h.hazard])}${full?.snow ? ` · ${n1(full.snow.min24)}–${n1(full.snow.max24)} cm/24 h` : ''}</b><span class="sub">${full ? `${full.agreement.detect} von ${full.agreement.available} Modellfamilien · ` : ''}Sicherheit ${esc(h.confidence)} · Prognose</span>`]);
  } else q.push(['Warum', R.unclear ? '<b>Fehlende oder veraltete Daten</b><span class="sub">siehe Hinweis oben</span>' : '<b>Kein Glätte- oder Schneesignal</b><span class="sub">Temperatur und Niederschlag unkritisch</span>']);
  // 5 Was hat sich verändert?
  const recent = (S.hist?.changes || []).filter((c) => c.kind !== 'official_update' && Date.now() - Date.parse(c.created_at) < 24 * H);
  if (recent.length) {
    const c = [...recent].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
    const loc = S.ov.locations.find((l) => l.id === c.location_id);
    q.push(['Veränderung', `<b>${esc(c.title)}</b><span class="sub">${esc(loc?.name || '')} · ${esc(ago(c.created_at))}</span>`]);
  } else q.push(['Veränderung', '<b>Keine relevante Änderung</b><span class="sub">in den letzten 24 Stunden</span>']);
  return q;
}

function skyFor(a) {
  const now = Date.now();
  let night = true; let twilight = false;
  for (const s of a?.sun || []) {
    const r = Date.parse(s.sunrise); const st = Date.parse(s.sunset);
    if (now >= r && now <= st) night = false;
    if (Math.abs(now - r) < 45 * 60e3 || Math.abs(now - st) < 45 * 60e3) twilight = true;
  }
  const cur = a?.current; const h0 = a?.hourly?.[0];
  let cond = cur?.condition || 'dry';
  if ((a?.measured || []).some((m) => m.hazard === 'freezing_rain') || (h0?.hazards || []).includes('freezing_rain')) cond = 'freezing_rain';
  else if (cond === 'dry' && h0 && (h0.precip || 0) >= 0.1) cond = (h0.snow || 0) > 0.05 ? 'snow' : 'rain';
  const wet = (a?.hourly || []).slice(0, 4).some((r) => (r.prob || 0) >= 60 || (r.precip || 0) >= 0.1);
  const st = skyState({ night: night && !twilight, twilight, cond, cloud: wet ? 'overcast' : 'clear' });
  st.frost = (cur?.temp ?? h0?.temp ?? 5) <= 0.5;
  return st;
}

function hero(R) {
  const a = S.det?.assessment; const loc = S.det?.location;
  const cur = a?.current; const h0 = a?.hourly?.[0];
  const measured = cur?.temp !== undefined && cur?.temp !== null;
  const t = measured ? cur.temp : h0?.temp ?? null;
  const issues = [...new Set([
    ...(R.incomplete.length ? [`${R.incomplete.map((l) => l.name).join(', ')}: Bewertung unvollständig`] : []),
    ...(a?.dataIssues || []),
  ])];
  if (a && Date.now() - Date.parse(a.createdAt) > 45 * 60e3) issues.unshift(`Letzte Bewertung ${ago(a.createdAt)}`);
  const nc = a?.nowcast;
  const plan = S.ov.plan;
  return `<section class="hero" aria-label="Aktuelle Lage">
    <canvas class="sky" id="sky" aria-hidden="true"></canvas>
    <div class="hero-in">
      <div class="hero-main">
        <div class="eyebrow">Region Braunschweig · ${R.act.length} Einsatzgebiete${plan?.mode === 'off' ? ' · Basisbetrieb' : ''}</div>
        ${issues.length ? `<div class="alert" role="alert">${warnIco}<div><b>Daten fehlen oder sind veraltet – keine Entwarnung ableiten</b><span class="clamp">${esc(issues.slice(0, 3).join(' · '))}</span> <a href="#quellen">Quellen prüfen</a></div></div>` : ''}
        <div class="level lv lv-${R.lvKey}">${glyph(R.lvKey, 'mark')}<div><div class="word">${esc(LV[R.lvKey].name)}</div><div class="what">${esc(R.unclear ? 'Keine belastbare Bewertung – keine Entwarnung' : LV[R.lvKey].what)}</div></div></div>
        <dl class="qa">${answers(R).map(([k, v]) => `<div><dt><span class="lg">${esc(k)}</span><span class="sh" aria-hidden="true">${esc(QSHORT[k] || k)}</span></dt><dd>${v}</dd></div>`).join('')}</dl>
      </div>
      <aside class="hero-side" aria-label="Wetter am gewählten Ort">
        <div class="place">${esc(loc?.name || '–')}</div>
        <div class="temp num">${t === null ? '–' : n1(t)}<span class="u">°C</span></div>
        <div class="cond">${measured ? esc(COND[cur.condition] || cur.condition || 'gemessen') : 'Prognose – keine aktuelle Messung'}</div>
        <dl class="facts">
          <div><dt>Boden</dt><dd>${deg(h0?.ground)}</dd></div>
          <div><dt>Taupunkt</dt><dd>${deg(cur?.dew ?? h0?.dew)}</dd></div>
          <div><dt>Radar</dt><dd>${nc ? (nc.raining ? 'Niederschlag' : nc.expected ? `in ${nc.minutes} min` : 'trocken') : '–'}</dd></div>
        </dl>
        <div class="src">${measured ? `gemessen ${esc(fHm(cur.timestamp))}${cur.station ? ` · ${esc(cur.station)}` : ''}` : 'Stationsmessung fehlt'}<br>Bewertung ${a ? esc(ago(a.createdAt)) : '–'}</div>
      </aside>
    </div>
  </section>`;
}

const placesBar = () => `<div class="places" role="tablist" aria-label="Einsatzgebiet wählen">${S.ov.locations.filter((l) => l.active).map((l) => `<button class="place-btn${l.id === S.sel ? ' on' : ''}" data-loc="${l.id}" role="tab" aria-selected="${l.id === S.sel}" type="button">${glyph(l.level || 'none')}${esc(l.name)}</button>`).join('')}</div>`;
function bindPlaces(root) { $$('[data-loc]', root).forEach((b) => b.addEventListener('click', () => selectLoc(Number(b.dataset.loc)))); }

function regionsList() {
  return `<div class="regions">${S.ov.locations.filter((l) => l.active).map((l) => {
    const hz = l.hazards || []; const off = l.official || [];
    const txt = hz.length ? hz.slice(0, 2).map((h) => `${h.label || HZ[h.hazard]} ${when(h.start)}`).join(' · ')
      : off.length ? `DWD: ${off[0].event}` : l.level ? 'ohne Befund' : 'noch keine Bewertung';
    return `<button class="region${l.id === S.sel ? ' on' : ''}" data-loc="${l.id}" type="button">${glyph(l.level || 'none')}<span class="nm">${esc(l.name)}${l.level && !l.complete ? ' <span class="tag warn">unvollständig</span>' : ''}</span><span class="t num">${l.temp === null ? '–' : `${n1(l.temp)}°`}</span><span class="rz">${esc(txt)}${off.length && hz.length ? ` · DWD: ${esc(off[0].event)}` : ''}</span></button>`;
  }).join('')}</div>`;
}

function tlSection(a, { full = false } = {}) {
  const loc = S.det?.location;
  return `<div class="panel">
    <div class="sec-head"><h2>${S.tlMode === '24' ? 'Nächste 24 Stunden' : 'Nächste 48 Stunden'}</h2><span class="mute">${esc(loc?.name || '')} · Prognose</span>
      <div class="end seg" role="group" aria-label="Darstellung">${[['24', '24 h'], ['48', '48 h'], ['table', 'Tabelle']].map(([k, t]) => `<button type="button" data-tl="${k}" class="${S.tlMode === k ? 'on' : ''}" aria-pressed="${S.tlMode === k}">${t}</button>`).join('')}</div></div>
    ${a ? (S.tlMode === 'table' ? `<div class="scroll">${hourlyTable(a)}</div>` : `<div id="tl" class="tl"></div>${timelineLegend(a)}`) : '<p class="mute">Noch keine Bewertung für diesen Ort.</p>'}
    ${full && a ? '<p class="note">Hinterlegt: Zeiträume ab Orange (Prognose) und amtliche Warnungen. Die Stufenleiste zeigt je Stunde die abgeleitete Gefahr. Prognosen sind keine Messungen.</p>' : ''}
  </div>`;
}
function bindTl(root, a) {
  $$('[data-tl]', root).forEach((b) => b.addEventListener('click', () => { S.tlMode = b.dataset.tl; render(); }));
  const host = $('#tl', root);
  if (host && a) { drawTimeline(host, a, { hours: S.tlMode === '24' || innerWidth < 560 ? 24 : 48 }); cleanup.push(() => host._ro?.disconnect()); }
}

function hazardsDetail(a, { withReasons = true } = {}) {
  if (!a) return '<p class="mute">Keine Bewertung vorhanden – keine Entwarnung.</p>';
  const items = [
    ...(a.measured || []).map((m) => ({ ...m, label: HZ[m.hazard] || m.hazard, kind: 'measured' })),
    ...(a.official || []).map((w) => ({ hazard: w.hazard, level: w.level, label: w.event, kind: 'official', start: w.onset, end: w.expires, w })),
    ...(a.hazards || []).filter((h) => h.level !== 'green'),
  ];
  if (!items.length) return `<p class="mute">${a.complete ? 'Keine winterdienstrelevante Gefahr erkannt.' : 'Keine Gefahr erkannt – Datenlage unvollständig, daher keine Entwarnung.'}</p>`;
  const KL = { measured: 'gemessen', official: 'amtlich', forecast: 'Prognose' };
  return `<div class="hz-list">${items.map((h) => `<div class="hz">
    <div class="l1">${badge(h.level)}<h3>${esc(h.label)}</h3><span class="tag">${KL[h.kind] || 'Prognose'}</span></div>
    <div class="l2">${h.kind === 'measured' ? esc(h.reason)
      : h.kind === 'official' ? `${esc(when(h.start))} bis ${esc(h.end ? when(h.end) : 'offen')}${h.w.headline ? ` · ${esc(h.w.headline)}` : ''}`
      : `${esc(when(h.start))}${h.end ? ` bis ${esc(when(h.end))}` : ''} · ${h.agreement.detect} von ${h.agreement.available} Familien · Sicherheit ${esc(h.confidence)}${h.snow ? ` · ${n1(h.snow.median24)} cm/24 h (${n1(h.snow.min24)}–${n1(h.snow.max24)})` : ''}`}</div>
    ${withReasons && h.kind === 'forecast' ? `<details><summary>Begründung</summary><ul>${(h.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}${h.agreement.missing?.length ? `<li>Kein Signal: ${esc(h.agreement.missing.join(', '))}</li>` : ''}${(h.notes || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
    ${withReasons && h.kind === 'official' && h.w.description ? `<details><summary>Warntext</summary><p class="s mute">${esc(h.w.description)}${h.w.instruction ? `<br>${esc(h.w.instruction)}` : ''}</p></details>` : ''}
  </div>`).join('')}</div>`;
}

function days(a) {
  const d = a?.daily || [];
  if (!d.length) return '<p class="mute">Kein Ausblick verfügbar.</p>';
  const lo = Math.min(-4, ...d.map((x) => x.tMinLow ?? x.tMin ?? 0)); const hi = Math.max(8, ...d.map((x) => x.tMax ?? 0));
  const p = (v) => ((v - lo) / (hi - lo)) * 100;
  return `<div class="days">${d.map((x, i) => `<div class="day${i >= 3 ? ' far' : ''}"><div class="d">${esc(fDay(x.day))}</div>${glyph(x.level)}
    <div class="tt num">${n1(x.tMax)}° <span>${n1(x.tMin)}°</span></div>
    <div class="rng" title="${n1(x.tMin)} bis ${n1(x.tMax)} °C"><i style="left:${p(x.tMin ?? 0)}%;width:${Math.max(2, p(x.tMax ?? 0) - p(x.tMin ?? 0))}%"></i><b style="left:${p(0)}%"></b></div>
    <div class="pp">${x.snow > 0.1 ? `${n1(x.snow)} cm` : x.precip >= 0.2 ? `${n1(x.precip)} mm` : '&nbsp;'}</div></div>`).join('')}</div>`;
}

// ------------------------------------------------------------------ Nachrichten als Lagebild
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
function newsBrief({ compact = false } = {}) {
  const g = groupNews(S.news);
  const live = [...g.current, ...g.future];
  if (!live.length && !g.past.length) return '<p class="mute">Keine winterdienstrelevanten Meldungen in den letzten Tagen.</p>';
  if (compact) return live.length ? `<div class="news-list">${newsItems(live.slice(0, 4))}</div>` : '<p class="mute">Nichts Aktuelles – nur zurückliegende Meldungen.</p>';
  const lead = g.current[0] || g.future[0];
  const leadCat = lead && (g.current.includes(lead) ? 'Aktuell' : 'Angekündigt');
  const col = (t, all) => {
    const list = all.filter((n) => n !== lead);
    const empty = all.includes(lead) ? '<p class="empty">Nur die oben hervorgehobene Meldung.</p>' : '<p class="empty">Keine Meldungen.</p>';
    return `<div class="brief-col"><h3>${t}</h3>${list.length ? newsItems(list.slice(0, 8)) : empty}</div>`;
  };
  return `${lead ? `<div class="brief-lead"><span class="k">Wichtigste Entwicklung · ${leadCat} · ${esc(lead.source || '')}${lead.published_at ? `, ${esc(when(lead.published_at))}` : ''}</span><a href="${esc(lead.url)}" target="_blank" rel="noopener noreferrer">${esc(lead.title)}</a>${lead.summary ? `<p class="mute s">${lead.ai ? 'KI-Zusammenfassung: ' : ''}${esc(lead.summary)}</p>` : ''}</div>` : ''}
    <div class="brief-cols">${col('Aktuell', g.current)}${col('Angekündigt', g.future)}${col('Zurückliegend', g.past)}</div>`;
}

function dataNote(a) {
  if (!a) return `<div class="sec"><div class="alert page-alert">${warnIco}<div><b>Noch keine Bewertung</b>Die ersten Daten werden abgerufen. Bis dahin gilt keine Entwarnung.</div></div></div>`;
  const issues = a.dataIssues || [];
  if (!issues.length && a.complete) return '';
  return `<div class="sec tight"><div class="alert page-alert" role="alert">${warnIco}<div><b>Datenlage eingeschränkt – keine Entwarnung ableiten</b>${esc(issues.join(' · '))}</div></div></div>`;
}
const pageHead = (title, sub) => `<div class="page-head"><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div>`;

// ------------------------------------------------------------------ Ansicht: Lage
function vLage() {
  const el = $('#v-lage'); const R = region(); const a = S.det?.assessment;
  el.innerHTML = `${hero(R)}
  <div class="wrap">
    <div class="sec">${placesBar()}</div>
    <div class="sec">${tlSection(a)}</div>
    <div class="sec"><div class="grid">
      <div class="c7 desk-only"><div class="sec-head"><h2>Karte</h2><span class="mute">Radar, Zugrichtung, Warngebiete</span><a class="end" href="#karte">Vergrößern</a></div><div class="map-wrap map-mid" id="map"></div></div>
      <div class="c5"><div class="sec-head"><h2>Einsatzgebiete</h2><span class="mute">Stufe · Gefahr · Temperatur</span></div>${regionsList()}</div>
    </div></div>
    <div class="sec"><div class="grid">
      <div class="c7"><div class="sec-head"><h2>Gefahren · ${esc(S.det?.location?.name || '')}</h2><a class="end" href="#prognose">Modellvergleich</a></div>${hazardsDetail(a, { withReasons: false })}${a && (a.hazards || []).some((h) => h.level !== 'green') ? `<div class="agree-wrap">${agreement(a, { compact: true })}</div>` : ''}</div>
      <div class="c5"><div class="sec-head"><h2>Lagebild</h2><span class="mute">ergänzend</span><a class="end" href="#lagebild">Alle</a></div>${newsBrief({ compact: true })}</div>
    </div></div>
    <div class="sec"><div class="sec-head"><h2>Sieben Tage</h2><span class="mute">${esc(S.det?.location?.name || '')} · ab Tag 4 deutlich unsicherer</span></div>${days(a)}</div>
  </div>`;
  const stop = mountSky($('#sky', el), skyFor(a)); if (typeof stop === 'function') cleanup.push(stop);
  bindPlaces(el); bindTl(el, a);
  const mh = $('#map', el);
  if (mh && mh.offsetParent !== null) mountMapInto(mh, true);
}
function mountMapInto(host, compact) {
  if (!S.map) { host.innerHTML = '<div class="map-empty">Kartendaten nicht verfügbar – Server nicht erreichbar.</div>'; return; }
  const m = mountMap(host, S.map, { places: S.ov.locations, selected: S.sel, onSelect: selectLoc, compact });
  cleanup.push(() => m.destroy());
}

// ------------------------------------------------------------------ Ansicht: Prognose
function vPrognose() {
  const el = $('#v-prognose'); const a = S.det?.assessment;
  el.innerHTML = `<div class="wrap">
    ${pageHead('Prognose', `${esc(S.det?.location?.name || '')} · Zeitleiste, Modellvergleich und Begründung`)}
    <div class="sec tight">${placesBar()}</div>
    ${dataNote(a)}
    <div class="sec">${tlSection(a, { full: true })}</div>
    <div class="sec"><div class="grid">
      <div class="c6"><div class="sec-head"><h2>Übereinstimmung der Modelle</h2></div>${a ? agreement(a) : '<p class="mute">–</p>'}</div>
      <div class="c6"><div class="sec-head"><h2>Temperatur je Modellfamilie</h2><span class="mute">48 h · Median hervorgehoben</span></div><div id="fam" class="fam"></div>
        <details class="more"><summary>Alle Einzelmodelle</summary><div class="scroll">${a ? modelTable(a) : ''}</div></details></div>
    </div></div>
    <div class="sec"><div class="sec-head"><h2>Gefahren mit Begründung</h2></div>${hazardsDetail(a)}</div>
    <div class="sec"><div class="sec-head"><h2>Sieben Tage</h2><span class="mute">ab Tag 4 deutlich unsicherer</span></div>${days(a)}</div>
  </div>`;
  bindPlaces(el); bindTl(el, a);
  const f = $('#fam', el); if (f && a) { drawFamilies(f, a); cleanup.push(() => f._ro?.disconnect()); }
}

// ------------------------------------------------------------------ Ansicht: Karte
function vKarte() {
  const el = $('#v-karte');
  el.innerHTML = `<div class="wrap">
    ${pageHead('Karte', 'DWD-Radar (gemessen und 2-h-Vorhersage), Zugrichtung, amtliche Warngebiete und Einsatzgebiete')}
    <div class="sec tight"><div class="grid"><div class="c8"><div class="map-wrap map-tall" id="map"></div>
      <p class="note">Bewusst ohne Kartenhintergrund: dargestellt werden nur echte Daten. Ringe im Abstand von 25 km um den Regionsmittelpunkt, graue Punkte sind nicht überwachte Bezugsorte. Zugrichtung aus der Verlagerung des Niederschlagsschwerpunkts (Näherung).</p></div>
      <div class="c4">${regionsList()}</div></div></div></div>`;
  bindPlaces(el);
  mountMapInto($('#map', el), false);
}

// ------------------------------------------------------------------ Ansicht: Lagebild
function vLagebild() {
  const el = $('#v-lagebild');
  const offs = []; const idx = new Map();
  for (const l of S.ov.locations.filter((x) => x.active)) {
    for (const o of l.official || []) {
      const k = `${o.event}|${o.onset}`;
      if (idx.has(k)) { idx.get(k).locs.push(l.name); continue; }
      const e = { ...o, locs: [l.name] }; idx.set(k, e); offs.push(e);
    }
  }
  offs.sort((x, y) => LI(y.level) - LI(x.level));
  el.innerHTML = `<div class="wrap">
    ${pageHead('Lagebild', 'Amtliche Warnungen und regionale Meldungen – kompakt')}
    <div class="sec tight"><div class="sec-head"><h2>Amtliche Warnungen</h2><span class="mute">Deutscher Wetterdienst</span></div>
      ${offs.length ? `<div class="hz-list">${offs.map((o) => `<div class="hz"><div class="l1">${badge(o.level)}<h3>${esc(o.event)}</h3><span class="tag">amtlich</span></div><div class="l2">${esc(when(o.onset))} bis ${esc(o.expires ? when(o.expires) : 'offen')} · ${esc(o.locs.join(', '))}</div></div>`).join('')}</div>` : '<p class="mute">Keine aktiven amtlichen Warnungen für die Einsatzgebiete.</p>'}</div>
    <div class="sec"><div class="sec-head"><h2>Regionale Meldungen</h2><span class="mute">Überschrift, Quelle, Zeit, Region – Link zur Originalquelle</span></div>
      ${newsBrief()}
      <p class="note">Ergänzende Information aus öffentlichen Feeds. Meldungen verändern keine Warnstufe und lösen keine Benachrichtigung aus; Inhalte werden als ungeprüfte externe Daten behandelt.</p></div>
  </div>`;
}

// ------------------------------------------------------------------ Ansicht: Verlauf (inkl. Rückmeldungen, Berichte)
const OUTCOME = { occurred: 'Gefahr eingetreten', not_occurred: 'Nicht eingetreten', earlier: 'Früher eingetreten', later: 'Später eingetreten', missed: 'Nicht erkannt' };
const NSTAT = { sent: 'gesendet', deferred: 'Nachtruhe', no_channel: 'kein Kanal', failed: 'Fehler', partial: 'teilweise' };
async function vVerlauf() {
  const el = $('#v-verlauf');
  el.innerHTML = `<div class="wrap">${pageHead('Verlauf')}<p class="mute">Lade …</p></div>`;
  const locs = S.ov.locations.filter((l) => l.active);
  const [fb, rp, ...dets] = await Promise.all([
    api('/api/feedback').catch(() => null), api('/api/reports').catch(() => ({ reports: [] })),
    ...locs.map((l) => (l.id === S.sel && S.det ? Promise.resolve(S.det) : api(`/api/location/${l.id}`).catch(() => null))),
  ]);
  if (S.view !== 'verlauf') return;
  const t0 = Date.now() - 7 * 24 * H; const span = 7 * 24 * H;
  const strip = (l, d) => {
    const lh = d?.levelHistory || [];
    if (!lh.length) return `<div class="strip"><span>${esc(l.name)}</span><span class="dim s">noch kein Verlauf</span></div>`;
    const rects = lh.map((x, i) => {
      const s = Math.max(t0, Date.parse(x.created_at)); const e = lh[i + 1] ? Date.parse(lh[i + 1].created_at) : Date.now();
      return `<rect x="${(((s - t0) / span) * 100).toFixed(2)}%" width="${Math.max(0.15, ((e - s) / span) * 100).toFixed(2)}%" y="3" height="14" class="lv lv-${x.level}" fill="var(--c)"${x.complete ? '' : ' opacity=".35"'}/>`;
    }).join('');
    return `<div class="strip"><span>${esc(l.name)}</span><svg role="img" aria-label="Stufenverlauf ${esc(l.name)}, sieben Tage">${rects}</svg></div>`;
  };
  const canAdmin = !!adminToken() && S.ov.adminEnabled;
  const fbForm = (type, id) => `<form class="fb" data-type="${type}" data-id="${esc(id)}"><select aria-label="Ergebnis">${Object.entries(OUTCOME).filter(([k]) => k !== 'missed').map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><input type="number" step="0.5" min="0" max="72" placeholder="± h" aria-label="Abweichung in Stunden"><input placeholder="Notiz (optional)" aria-label="Notiz" maxlength="1000"><button class="btn small" type="submit">Speichern</button></form>`;
  const relevant = (S.hist?.changes || []).filter((c) => ['new', 'phase_change', 'escalation', 'earlier', 'more_snow', 'colder', 'official_new', 'measured', 'short_term'].includes(c.kind)).slice(0, 25);
  const st = fb?.stats || {};
  const days7 = Array.from({ length: 8 }, (_, i) => t0 + i * 24 * H);
  el.innerHTML = `<div class="wrap">
    ${pageHead('Verlauf', 'Warnstufen der letzten sieben Tage, Rückmeldungen zur Prognosequalität, Berichte und Benachrichtigungen')}
    <div class="sec tight"><div class="strips">${locs.map((l, i) => strip(l, dets[i])).join('')}
      <div class="strip axis"><span></span><div>${days7.map((d) => `<i>${esc(new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short' }).format(new Date(d)))}</i>`).join('')}</div></div></div>
      <p class="note">Blasse Abschnitte: Bewertung bei unvollständiger Datenlage.</p></div>
    <div class="sec"><div class="grid">
      <div class="c7"><div class="sec-head"><h2>Prognosequalität bewerten</h2><span class="mute">vergangene Meldungen</span></div>
        ${canAdmin ? '' : '<p class="note">Zum Speichern von Rückmeldungen das Admin-Token unter „Einstellungen“ hinterlegen.</p>'}
        <div class="row-list">${relevant.length ? relevant.slice(0, 8).map((c) => `<div class="row-item col"><div class="l1">${badge(c.level, KIND[c.kind] || c.kind)}<b>${esc(c.title)}</b></div><div class="dim s">${esc(S.ov.locations.find((l) => l.id === c.location_id)?.name || '')} · ${esc(fDmHm(c.created_at))}${c.payload?.start ? ` · erwartet ${esc(fWdHm(c.payload.start))}` : ''}</div>${canAdmin ? fbForm('change', c.id) : ''}</div>`).join('') : '<p class="empty">Noch keine bewertbaren Meldungen.</p>'}</div>
        ${relevant.length > 8 ? `<details class="more"><summary>Ältere Meldungen (${relevant.length - 8})</summary><div class="row-list">${relevant.slice(8).map((c) => `<div class="row-item col"><div class="l1">${badge(c.level, KIND[c.kind] || c.kind)}<b>${esc(c.title)}</b></div><div class="dim s">${esc(S.ov.locations.find((l) => l.id === c.location_id)?.name || '')} · ${esc(fDmHm(c.created_at))}</div>${canAdmin ? fbForm('change', c.id) : ''}</div>`).join('')}</div></details>` : ''}
        <details class="more"><summary>Nicht erkannte Gefahr melden</summary>
          <form class="form" id="missed"><div class="fields">
            <label class="f">Einsatzgebiet<select id="m-loc">${locs.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
            <label class="f">Gefahr<select id="m-hz">${['freezing_wet', 'freezing_rain', 'snow', 'hoarfrost', 'refreeze', 'ground_frost'].map((h) => `<option value="${h}">${HZ[h]}</option>`).join('')}</select></label>
            <label class="f">Zeitpunkt<input id="m-time" type="datetime-local"></label>
            <label class="f grow">Notiz<input id="m-note" maxlength="1000" placeholder="z. B. Brücke glatt gegen 05:30"></label></div>
            <div><button class="btn" type="submit"${canAdmin ? '' : ' disabled'}>Melden</button> <span class="msg" id="m-msg"></span></div></form></details>
      </div>
      <div class="c5"><div class="sec-head"><h2>Auswertung</h2><span class="mute">beschreibend</span></div>
        ${Object.keys(st).length ? `<div class="scroll"><table><thead><tr><th>Gefahr</th><th class="n">Rückm.</th><th class="n">Treffer</th><th class="n">Fehlalarm</th><th class="n">Nicht erkannt</th></tr></thead><tbody>${Object.entries(st).map(([h, x]) => `<tr><td>${esc(HZ[h] || h)}</td><td class="n">${x.total}</td><td class="n">${x.hitRate === null ? '–' : `${x.hitRate} %`}</td><td class="n">${x.falseAlarmRate === null ? '–' : `${x.falseAlarmRate} %`}</td><td class="n">${x.missed}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Noch keine Rückmeldungen.</p>'}
        <p class="note">Rückmeldungen werden nur gespeichert und ausgewertet. Warnschwellen ändern sich dadurch <b>nicht</b> – Anpassungen erfolgen bewusst unter „Einstellungen“.</p>
        ${canAdmin ? '<button class="btn small" id="csv" type="button">Rückmeldungen als CSV</button>' : ''}</div>
    </div></div>
    <div class="sec"><div class="grid">
      <div class="c6"><div class="sec-head"><h2>Lageberichte</h2></div>
        ${rp.reports.length ? `<div class="row-list">${rp.reports.map((r) => `<details class="row-item"><summary>${badge(r.level)}<span>${esc(r.kind === 'evening' ? 'Abendbericht' : r.kind === 'morning' ? 'Morgenbericht' : 'Bericht')} · ${esc(fDmHm(r.created_at))}</span><span class="dim s end">${esc(NSTAT[r.status] || r.status || '')}</span></summary><pre class="msg-text">${esc(htmlToText(r.text))}</pre></details>`).join('')}</div>` : '<p class="empty">Noch keine Berichte erstellt.</p>'}</div>
      <div class="c6"><div class="sec-head"><h2>Benachrichtigungen</h2></div>
        ${S.hist.notifications.length ? `<div class="row-list">${S.hist.notifications.slice(0, 12).map((x) => `<details class="row-item"><summary>${badge(x.level)}<span>${esc(fDmHm(x.created_at))} · ${esc(htmlToText(x.text).split('\n')[0].slice(0, 64))}</span><span class="dim s end">${esc(NSTAT[x.status] || x.status)}</span></summary><pre class="msg-text">${esc(htmlToText(x.text))}</pre>${x.error ? `<p class="msg err">${esc(x.error)}</p>` : ''}</details>`).join('')}</div>` : '<p class="empty">Noch keine Benachrichtigungen.</p>'}</div>
    </div></div>
    <div class="sec"><div class="sec-head"><h2>Amtliche Warnungen</h2><span class="mute">${esc(S.det?.location?.name || '')} · letzte 30</span></div>
      ${(S.det?.warningHistory || []).length ? `<div class="scroll"><table class="stack"><thead><tr><th>Ereignis</th><th>Gültig</th><th>Stufe</th><th>Erstmals</th><th>Beendet</th>${canAdmin ? '<th>Rückmeldung</th>' : ''}</tr></thead><tbody>${S.det.warningHistory.map((w) => `<tr><td data-l="Ereignis">${esc(w.event)}</td><td data-l="Gültig">${esc(fDmHm(w.onset))} – ${w.expires ? esc(fDmHm(w.expires)) : 'offen'}</td><td data-l="Stufe">${badge(w.level)}</td><td data-l="Erstmals">${esc(fDmHm(w.first_seen))}</td><td data-l="Beendet">${w.ended_at ? esc(fDmHm(w.ended_at)) : 'aktiv'}</td>${canAdmin ? `<td data-l="Rückmeldung">${fbForm('warning', w.id)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="empty">Keine Warnungen erfasst.</p>'}</div>
  </div>`;
  $$('form.fb', el).forEach((f) => f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const [sel, off, note] = f.querySelectorAll('select, input');
    try {
      await api('/api/admin/feedback', { method: 'POST', body: JSON.stringify({ refType: f.dataset.type, refId: f.dataset.id, outcome: sel.value, offsetHours: off.value ? Number(off.value) : undefined, note: note.value || undefined }) });
      f.innerHTML = `<span class="msg ok">Gespeichert: ${esc(OUTCOME[sel.value])}</span>`;
    } catch (e) { f.querySelector('.msg')?.remove(); f.insertAdjacentHTML('beforeend', `<span class="msg err">${esc(e.message)}</span>`); }
  }));
  $('#missed', el)?.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const m = $('#m-msg', el);
    try {
      await api('/api/admin/feedback', { method: 'POST', body: JSON.stringify({ refType: 'free', outcome: 'missed', locationId: Number($('#m-loc', el).value), hazard: $('#m-hz', el).value, time: $('#m-time', el).value ? new Date($('#m-time', el).value).toISOString() : undefined, note: $('#m-note', el).value || undefined }) });
      m.className = 'msg ok'; m.textContent = 'Gespeichert.';
    } catch (e) { m.className = 'msg err'; m.textContent = e.message; }
  });
  $('#csv', el)?.addEventListener('click', async () => {
    try { const b = await api('/api/admin/feedback.csv'); const u = URL.createObjectURL(b); const x = document.createElement('a'); x.href = u; x.download = 'rueckmeldungen.csv'; x.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); } catch (e) { alert(e.message); }
  });
}
function htmlToText(s) {
  return String(s || '').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

// ------------------------------------------------------------------ Ansicht: Quellen
const SRC = { warnings: 'DWD-Warnungen', observations: 'DWD-Stationsmessung', radar: 'DWD-Radar am Ort', models: 'Open-Meteo Modelle', mosmix: 'DWD MOSMIX', mosmix_kmz: 'MOSMIX direkt (KMZ)', metno: 'MET Norway', region_radar: 'Radarbild Region', regionRadar: 'Radarbild Region', map_warnings: 'Warngebiete Karte', mapWarnings: 'Warngebiete Karte', autobahn: 'Autobahn GmbH' };
async function vQuellen() {
  const el = $('#v-quellen');
  el.innerHTML = `<div class="wrap">${pageHead('Datenquellen')}<p class="mute">Lade …</p></div>`;
  let s;
  try { s = await api('/api/sources'); } catch (e) { el.innerHTML = `<div class="wrap">${pageHead('Datenquellen')}<div class="alert page-alert">${warnIco}<div><b>Nicht abrufbar</b>${esc(e.message)}</div></div></div>`; return; }
  if (S.view !== 'quellen') return;
  const plan = s.plan; const locs = S.ov.locations.filter((l) => l.active);
  const vClass = (v) => (String(v).startsWith('live') ? 'ok' : v === 'nicht verfügbar' ? 'no' : '');
  const ver = (id) => { const v = s.verification[id] || 'noch nicht verifiziert'; return `<span class="verif ${vClass(v)}"><i></i>${esc(v)}</span>`; };
  const perLoc = ['warnings', 'observations', 'radar', 'mosmix', 'mosmix_kmz', 'metno', 'models'].filter((x) => s.status.some((r) => r.source === x));
  const cell = (src, l) => {
    const r = s.status.find((x) => x.source === src && x.location_id === l.id);
    if (!r) return '<span class="cell-dot never" title="noch kein Abruf"><span class="sr">noch kein Abruf</span></span>';
    const t = `${r.last_success ? `zuletzt erfolgreich ${fDmHm(r.last_success)}` : 'nie erfolgreich'}${r.last_error ? ` – ${r.last_error}` : ''}`;
    return `<span class="cell-dot ${r.stale ? 'stale' : ''}" title="${esc(t)}"><span class="sr">${r.stale ? 'veraltet' : 'aktuell'}</span></span>`;
  };
  const glob = s.status.filter((r) => r.location_id === 0);
  const modeName = { off: 'Kostenloser Basisbetrieb', commercial: 'Erweiterung: Open-Meteo mit Schlüssel', noncommercial: 'Open-Meteo ohne Schlüssel – nur Test' }[plan.mode] || plan.mode;
  const lc = s.lastCheck;
  el.innerHTML = `<div class="wrap">
    ${pageHead('Datenquellen', 'Betriebsart, Prüfstatus und Aktualität')}
    <div class="sec tight"><div class="grid">
      <div class="c7"><div class="sec-head"><h2>${esc(modeName)}</h2><span class="mute">Hauptprognose: ${esc(SRC[plan.primary] || plan.primary)}</span></div>
        <div class="row-list">${plan.active.map((x) => `<div class="row-item"><div><b>${esc(x.name)}</b><div class="dim s">${esc(x.licence)}</div></div><span class="end">${ver(x.id)}</span></div>`).join('')}</div>
        ${plan.limits.length ? `<h3 class="sub-h">Einschränkungen dieser Betriebsart</h3><ul class="limits">${plan.limits.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>
      <div class="c5"><div class="sec-head"><h2>Letzte Produktivprüfung</h2></div>
        ${lc ? `<p class="s mute">${esc(fDmHm(lc.checkedAt))}${lc.independence ? ` · ${esc(lc.independence)}` : ''}</p><div class="row-list">${Object.entries(lc.sources || {}).map(([k, v]) => `<div class="row-item"><span>${esc(v.name || SRC[k] || k)}</span><span class="end"><span class="verif ${vClass(v.status)}"><i></i>${esc(v.status)}</span></span></div>`).join('')}</div>` : '<p class="mute">Noch nicht durchgeführt. Auf dem Server ausführen: <code>npm run check-sources</code> – das Ergebnis erscheint hier.</p>'}
        <p class="note">„live verifiziert“: im Betrieb erfolgreich abgerufen und verarbeitet · „nicht verfügbar“: bisher nur Fehler · „noch nicht verifiziert“: noch kein Abruf.</p></div>
    </div></div>
    <div class="sec"><div class="sec-head"><h2>Aktualität je Einsatzgebiet</h2><span class="mute">● aktuell · ◌ veraltet · ┄ noch nie</span></div>
      <div class="scroll"><table class="matrix"><thead><tr><th>Quelle</th><th>Prüfstatus</th>${locs.map((l) => `<th>${esc(l.name)}</th>`).join('')}</tr></thead><tbody>
      ${perLoc.map((src) => `<tr><td>${esc(SRC[src] || src)}</td><td>${ver(src)}</td>${locs.map((l) => `<td>${cell(src, l)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
    <div class="sec"><div class="sec-head"><h2>Regionale Quellen und Nachrichten</h2></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Quelle</th><th>Zustand</th><th>Letzter Erfolg</th><th class="n">Fehler in Folge</th><th>Letzter Fehler</th></tr></thead><tbody>
      ${glob.map((r) => `<tr><td data-l="Quelle">${esc(SRC[r.source] || s.feeds.find((f) => `news:${f.id}` === r.source)?.name || r.source)}</td><td data-l="Zustand">${r.stale ? '<span class="tag warn">veraltet</span>' : '<span class="tag">aktuell</span>'}</td><td data-l="Letzter Erfolg">${r.last_success ? esc(ago(r.last_success)) : 'nie'}</td><td class="n" data-l="Fehler in Folge">${r.consecutive_failures}</td><td class="s" data-l="Letzter Fehler">${esc(r.last_error || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Noch keine Abrufe.</td></tr>'}</tbody></table></div></div>
    <div class="sec"><details class="more"><summary>Modellkatalog</summary><div class="scroll"><table class="stack"><thead><tr><th>Modell</th><th>Anbieter</th><th>Familie</th><th>Auflösung</th><th>Reichweite</th></tr></thead><tbody>${Object.entries(s.models).map(([id, m]) => `<tr><td data-l="Modell">${esc(m.label)} <span class="dim">${esc(id)}</span></td><td data-l="Anbieter">${esc(m.provider)}</td><td data-l="Familie">${esc(s.families[m.family] || m.family)}</td><td data-l="Auflösung">${esc(m.res)}</td><td data-l="Reichweite">${esc(m.range)}</td></tr>`).join('')}</tbody></table></div></details>
      <p class="note">Quellen: Deutscher Wetterdienst (DWD Open Data, CC BY 4.0) – Warnungen, Messungen, Radar, MOSMIX; Bright Sky (brightsky.dev); MET Norway (CC BY 4.0); Open-Meteo.com (CC BY 4.0, gewerblich nur mit Schlüssel); Autobahn GmbH des Bundes; OpenStreetMap Nominatim (ODbL) für die Ortssuche; Nachrichten nur als Überschrift mit Link zur Originalquelle.</p></div>
  </div>`;
}

// ------------------------------------------------------------------ Ansicht: Einstellungen
function vSettings() {
  const el = $('#v-einstellungen'); const o = S.ov; const s = o.settings;
  const lvOpt = (sel, from = 0) => LEVELS.slice(from).map((l) => `<option value="${l}"${l === sel ? ' selected' : ''}>${LV[l].name}</option>`).join('');
  const hh = (v) => Array.from({ length: 24 }, (_, i) => `<option value="${i}"${i === v ? ' selected' : ''}>${String(i).padStart(2, '0')}:00</option>`).join('');
  const numF = (id, label, v, step = 1) => `<label class="f">${label}<input id="${id}" type="number" step="${step}" value="${esc(v)}" inputmode="decimal"></label>`;
  el.innerHTML = `<div class="wrap">
    ${pageHead('Einstellungen', 'Änderungen erfordern das Admin-Token')}
    <div class="sec tight"><div class="grid">
      <div class="c6"><div class="sec-head"><h2>Zugang</h2></div>
        ${o.adminEnabled ? '' : `<div class="alert page-alert">${warnIco}<div><b>Verwaltung gesperrt</b>Auf dem Server ist kein ADMIN_TOKEN (mindestens 16 Zeichen) gesetzt.</div></div>`}
        <div class="form"><label class="f">Admin-Token (nur in diesem Browser gespeichert)<input type="password" id="tok" value="${esc(adminToken())}" autocomplete="off"></label>
        <div><button class="btn" id="tok-save" type="button">Speichern</button> <span class="msg" id="tok-msg"></span></div></div></div>
      <div class="c6"><div class="sec-head"><h2>Zustellung</h2></div>
        <dl class="kv"><dt>Telegram</dt><dd>${o.channels.telegram ? 'eingerichtet' : '<b>nicht eingerichtet</b>'}</dd><dt>ntfy</dt><dd>${o.channels.ntfy ? 'eingerichtet' : 'nicht eingerichtet'}</dd><dt>KI-Auswertung Meldungen</dt><dd>${o.ai ? 'aktiv' : 'aus'}</dd></dl>
        <p class="note">Empfänger und Zugangsdaten liegen ausschließlich serverseitig in Umgebungsvariablen. Damit nächtliche Warnungen ankommen, den Telegram-Chat im „Nicht stören“-Modus des Telefons als Ausnahme zulassen.</p>
        <div><button class="btn" id="t-send" type="button">Testnachricht senden</button> <span class="msg" id="t-msg"></span></div></div>
    </div></div>
    <div class="sec"><div class="sec-head"><h2>Einsatzgebiete</h2><span class="mute">per Name, Postleitzahl oder Koordinaten</span></div>
      <div class="row-list">${o.locations.map((l) => `<div class="row-item">${l.active ? glyph(l.level || 'none') : '<span class="glyph"></span>'}<div><b>${esc(l.name)}</b>${l.active ? '' : ' <span class="tag">inaktiv</span>'}<div class="dim s">${esc(l.postcode || '')} ${n1(l.lat, 4)}, ${n1(l.lon, 4)}</div></div>
        <span class="end btns"><button class="btn small" data-act="${l.id}" data-on="${l.active ? 0 : 1}" type="button">${l.active ? 'Deaktivieren' : 'Aktivieren'}</button><button class="btn small ghost" data-del="${l.id}" type="button">Löschen</button></span></div>`).join('')}</div>
      <div class="form add-loc"><div class="fields"><label class="f grow">Suche<input id="q" placeholder="z. B. Cremlingen, 38162 oder 52.21, 10.66"></label><button class="btn" id="q-go" type="button">Suchen</button></div>
        <div id="q-res" class="fields"></div>
        <div class="fields"><label class="f grow">Name<input id="nl-name"></label><label class="f">Breite<input id="nl-lat" inputmode="decimal"></label><label class="f">Länge<input id="nl-lon" inputmode="decimal"></label><button class="btn primary" id="nl-add" type="button">Hinzufügen</button></div>
        <span class="msg" id="loc-msg"></span></div></div>
    <div class="sec"><div class="grid">
      <div class="c6"><div class="sec-head"><h2>Benachrichtigung</h2></div><div class="form">
        <div class="fields"><label class="f">Melden ab<select id="s-min">${lvOpt(s.notifyMinLevel, 1)}</select></label></div>
        <fieldset><legend>Bei Gelb trotzdem melden für</legend><div class="fields">${['snow', 'freezing_rain', 'freezing_wet', 'hoarfrost', 'refreeze', 'ground_frost'].map((h) => `<label class="check"><input type="checkbox" class="s-y" value="${h}"${s.notifyYellowHazards.includes(h) ? ' checked' : ''}>${HZ[h]}</label>`).join('')}</div></fieldset>
        <fieldset><legend>Nachtruhe</legend><label class="check"><input type="checkbox" id="s-q"${s.quietHours.enabled ? ' checked' : ''}>Nachtruhe aktivieren</label>
          <div class="fields"><label class="f">von<select id="s-qs">${hh(s.quietHours.start)}</select></label><label class="f">bis<select id="s-qe">${hh(s.quietHours.end)}</select></label><label class="f">nachts sofort ab<select id="s-night">${lvOpt(s.nightMinLevel, 2)}</select></label></div>
          <p class="note">Standard: aus. Auch bei aktiver Nachtruhe werden Orange und Rot sowie Verschiebungen des möglichen Einsatzzeitpunkts sofort zugestellt; übrige Meldungen folgen gesammelt am Morgen.</p></fieldset>
      </div></div>
      <div class="c6"><div class="sec-head"><h2>Lageberichte</h2></div><div class="form">
        <div class="fields"><label class="check"><input type="checkbox" id="r-ev"${s.eveningReport.enabled ? ' checked' : ''}>Abendbericht</label><label class="f">Uhrzeit<input type="time" id="r-evt" value="${esc(s.eveningReport.time)}"></label></div>
        <div class="fields"><label class="check"><input type="checkbox" id="r-mo"${s.morningReport.enabled ? ' checked' : ''}>Morgenbericht</label><label class="f">Uhrzeit<input type="time" id="r-mot" value="${esc(s.morningReport.time)}"></label></div>
        <p class="note">Abend: Ausblick auf die Nacht (ca. 16 h). Morgen: Ausblick auf den Tag (ca. 12 h). Inhalt: Wetterlage, Gefahren, Beginn, Unsicherheit, Meldungen, mögliche Vorbereitung.</p>
        <div class="fields"><button class="btn small" id="r-prev" type="button">Vorschau erzeugen</button><button class="btn small" id="r-send" type="button">Jetzt senden</button></div>
        <pre class="msg-text" id="r-out" hidden></pre></div></div>
    </div></div>
    <div class="sec"><div class="sec-head"><h2>Warnschwellen</h2><span class="mute">gelten ab der nächsten Bewertung</span></div><div class="form">
      <div class="fields">
        ${numF('s-so', 'Schnee Orange ab cm/24 h', s.snowOrangeCm24h, 0.1)}${numF('s-sr', 'Schnee Rot ab cm/12 h', s.snowRedCm12h, 0.1)}${numF('s-fr', 'Frostkritisch ab °C', s.frostThresholdC, 0.1)}
        ${numF('s-cd', 'Wiederholsperre h', s.cooldownHours)}${numF('s-eh', 'Früherer Beginn ab h', s.earlierStartHours)}${numF('s-si', 'Mehr Schnee ab cm', s.snowIncreaseCm, 0.1)}${numF('s-td', 'Kälter ab K', s.tempDropK, 0.1)}
      </div>
      <div><button class="btn primary" id="s-save" type="button">Einstellungen speichern</button> <span class="msg" id="s-msg"></span></div>
    </div></div>
  </div>`;
  const msg = (id, text, kind) => { const m = $(id, el); m.textContent = text; m.className = `msg ${kind || ''}`; };
  $('#tok-save', el).onclick = () => { try { localStorage.setItem('wd-admin-token', $('#tok', el).value.trim()); msg('#tok-msg', 'Gespeichert.', 'ok'); } catch { msg('#tok-msg', 'Speichern nicht möglich.', 'err'); } };
  $('#t-send', el).onclick = async () => { try { const r = await api('/api/admin/test-notification', { method: 'POST' }); msg('#t-msg', r.status === 'sent' ? 'Testnachricht gesendet.' : `Status: ${r.status}`, r.status === 'sent' ? 'ok' : 'err'); } catch (e) { msg('#t-msg', e.message, 'err'); } };
  $('#q-go', el).onclick = async () => {
    try {
      const r = await api(`/api/admin/geocode?q=${encodeURIComponent($('#q', el).value)}`);
      $('#q-res', el).innerHTML = r.results.map((x, i) => `<button class="btn small" data-g="${i}" type="button">${esc(x.name)} <span class="dim">${esc(x.admin || '')} ${esc(x.postcode || '')}</span></button>`).join('') || '<span class="mute">Nichts gefunden.</span>';
      $$('[data-g]', el).forEach((b) => { b.onclick = () => { const g = r.results[b.dataset.g]; $('#nl-name', el).value = g.name; $('#nl-lat', el).value = g.lat; $('#nl-lon', el).value = g.lon; }; });
    } catch (e) { msg('#loc-msg', e.message, 'err'); }
  };
  $('#nl-add', el).onclick = async () => {
    try {
      await api('/api/admin/locations', { method: 'POST', body: JSON.stringify({ name: $('#nl-name', el).value, lat: Number($('#nl-lat', el).value.replace(',', '.')), lon: Number($('#nl-lon', el).value.replace(',', '.')) }) });
      await load(); msg('#loc-msg', 'Angelegt – Daten werden abgerufen.', 'ok');
    } catch (e) { msg('#loc-msg', e.message, 'err'); }
  };
  $$('[data-act]', el).forEach((b) => { b.onclick = async () => { try { await api(`/api/admin/locations/${b.dataset.act}`, { method: 'PATCH', body: JSON.stringify({ active: b.dataset.on === '1' }) }); await load(); } catch (e) { msg('#loc-msg', e.message, 'err'); } }; });
  $$('[data-del]', el).forEach((b) => { b.onclick = async () => { if (!confirm('Einsatzgebiet wirklich löschen?')) return; try { await api(`/api/admin/locations/${b.dataset.del}`, { method: 'DELETE' }); await load(); } catch (e) { msg('#loc-msg', e.message, 'err'); } }; });
  const body = () => {
    const v = (id) => Number($(id, el).value);
    return {
      notifyMinLevel: $('#s-min', el).value, nightMinLevel: $('#s-night', el).value,
      quietHours: { enabled: $('#s-q', el).checked, start: v('#s-qs'), end: v('#s-qe') },
      notifyYellowHazards: $$('.s-y:checked', el).map((c) => c.value),
      eveningReport: { enabled: $('#r-ev', el).checked, time: $('#r-evt', el).value || '17:00' },
      morningReport: { enabled: $('#r-mo', el).checked, time: $('#r-mot', el).value || '04:00' },
      snowOrangeCm24h: v('#s-so'), snowRedCm12h: v('#s-sr'), frostThresholdC: v('#s-fr'), cooldownHours: v('#s-cd'),
      earlierStartHours: v('#s-eh'), snowIncreaseCm: v('#s-si'), tempDropK: v('#s-td'),
    };
  };
  $('#s-save', el).onclick = async () => { try { S.ov.settings = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body()) }); msg('#s-msg', 'Gespeichert.', 'ok'); } catch (e) { msg('#s-msg', e.message, 'err'); } };
  const report = async (send) => {
    const out = $('#r-out', el); out.hidden = false; out.textContent = 'Erzeuge …';
    const kind = new Date().getHours() < 12 ? 'morning' : 'evening';
    try { const r = await api(`/api/admin/report/${kind}`, { method: 'POST', body: JSON.stringify({ send }) }); out.textContent = htmlToText(r.text); } catch (e) { out.textContent = e.message; }
  };
  $('#r-prev', el).onclick = () => report(false);
  $('#r-send', el).onclick = () => report(true);
}

// ------------------------------------------------------------------ Start
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('wd-theme', t); } catch { /* ignorieren */ }
  const m = $('meta[name=theme-color]'); if (m) m.content = t === 'light' ? '#eef2f7' : '#08111f';
  render();
}
$('#theme').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'));
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' || e.target.id === 'sheet-close') { $('#sheet').hidden = true; if (location.hash === '#mehr') history.replaceState(null, '', `#${S.view}`); } });
window.addEventListener('hashchange', route);
route();
load();
setInterval(() => { if (!document.hidden) load({ quiet: true }); }, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.loadedAt > 60e3) load({ quiet: true }); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
