// Winterdienst-Dashboard – ohne Framework, ohne externe Ressourcen.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'Europe/Berlin';
const fmt = (iso, o) => (iso ? new Intl.DateTimeFormat('de-DE', { timeZone: TZ, ...o }).format(new Date(iso)) : '–');
const fTime = (iso) => fmt(iso, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const fDateTime = (iso) => fmt(iso, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fHour = (iso) => fmt(iso, { hour: '2-digit', hourCycle: 'h23' }).replace(/\D/g, '');
const fDay = (d) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${d}T12:00:00Z`));
const rel = (iso) => {
  if (!iso) return 'nie';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'gerade eben'; if (m < 60) return `vor ${m} min`; if (m < 1440) return `vor ${Math.round(m / 60)} h`; return `vor ${Math.round(m / 1440)} d`;
};
const n1 = (x) => (x === null || x === undefined ? '–' : Number(x).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 0 }));

const LV = {
  green: { name: 'Grün', text: 'Kein relevantes Risiko erkannt' },
  yellow: { name: 'Gelb', text: 'Beobachten' },
  orange: { name: 'Orange', text: 'Bereitschaft prüfen' },
  red: { name: 'Rot', text: 'Akute Gefahr – Einsatzentscheidung erforderlich' },
};
const ICON = {
  green: '<svg class="icon" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13" fill="var(--c)"/><path d="M9 15.5l4 4 8-9" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
  yellow: '<svg class="icon" viewBox="0 0 30 30" aria-hidden="true"><rect x="2" y="2" width="26" height="26" rx="5" fill="var(--c)"/><circle cx="15" cy="15" r="4" fill="#191919"/></svg>',
  orange: '<svg class="icon" viewBox="0 0 30 30" aria-hidden="true"><path d="M15 2l13.5 25h-27z" fill="var(--c)"/><path d="M15 11v8" stroke="#191919" stroke-width="3" stroke-linecap="round"/><circle cx="15" cy="23" r="1.7" fill="#191919"/></svg>',
  red: '<svg class="icon" viewBox="0 0 30 30" aria-hidden="true"><path d="M10 2h10l8 8v10l-8 8H10l-8-8V10z" fill="var(--c)"/><path d="M15 8v9" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="15" cy="22" r="1.8" fill="#fff"/></svg>',
};
const HZ = {
  snow: 'Schneefall', freezing_rain: 'Eisregen', freezing_wet: 'Überfrierende Nässe', hoarfrost: 'Reifglätte', ground_frost: 'Bodenfrost',
  refreeze: 'Wiedergefrieren', temp_drop: 'Temperatursturz', zero_crossing: 'Wechsel um 0 °C', icy: 'Glätte (DWD)', frost: 'Frost (DWD)', thaw: 'Tauwetter (DWD)', nowcast: 'Kurzfristig (Radar)', other: 'Sonstige',
};
const KIND = {
  new: 'Neu', phase_change: 'Phasenwechsel', escalation: 'Verschärfung', earlier: 'Früher', more_snow: 'Mehr Schnee', colder: 'Kälter',
  all_clear: 'Entwarnung', all_clear_unconfirmed: 'Entwarnung (unbestätigt)', measured: 'Gemessen', short_term: 'Kurzfristig',
  official_new: 'Amtlich neu', official_update: 'Amtlich aktualisiert', official_end: 'Amtlich beendet',
};
const TEMPORAL = { future: 'angekündigt', current: 'aktuell', past: 'vergangen', irrelevant: 'nicht relevant' };
const chip = (lvl, text) => `<span class="chip lvl-${lvl || 'none'}">${esc(text ?? (LV[lvl]?.name || 'k. A.'))}</span>`;

const state = { overview: null, loc: null, detail: null, tab: 'lage', hourlyMode: 'chart' };
const adminToken = () => localStorage.getItem('wd-admin-token') || '';

async function api(path, opts = {}) {
  const headers = { ...(opts.body ? { 'Content-Type': 'application/json' } : {}) };
  if (path.startsWith('/api/admin/')) headers.Authorization = `Bearer ${adminToken()}`;
  const r = await fetch(path, { ...opts, headers });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

// ------------------------------------------------------------------ Laden
async function load() {
  try {
    state.overview = await api('/api/overview');
    const active = state.overview.locations.filter((l) => l.active);
    const fromHash = Number((location.hash.match(/loc-(\d+)/) || [])[1]);
    if (fromHash) state.loc = fromHash;
    if (!active.some((l) => l.id === state.loc)) state.loc = active[0]?.id || null;
    if (state.loc) state.detail = await api(`/api/location/${state.loc}`);
    $('#updated').innerHTML = `${state.overview.demo ? '<span class="tag-stale">DEMO – simulierte Daten, keine echte Wetterlage</span> ' : ''}Stand ${fDateTime(state.overview.generatedAt)} · automatische Aktualisierung`;
    renderLocbar(); render();
  } catch (e) {
    $('#updated').innerHTML = `<span class="tag-stale">Server nicht erreichbar: ${esc(e.message)}</span>`;
  }
}

function renderLocbar() {
  const bar = $('#locbar');
  bar.innerHTML = state.overview.locations.filter((l) => l.active).map((l) => `
    <button class="loc ${l.id === state.loc ? 'on' : ''} lvl-${l.level || 'none'}" data-loc="${l.id}" role="tab" aria-selected="${l.id === state.loc}">
      <span class="lvl-dot"></span>${esc(l.name)} <span class="muted small">${l.level ? LV[l.level].name : 'k. A.'}${!l.complete && l.level ? ' ⚠' : ''}</span>
    </button>`).join('') || '<span class="muted">Keine aktiven Einsatzgebiete – unter „Einstellungen“ anlegen.</span>';
  bar.querySelectorAll('[data-loc]').forEach((b) => b.addEventListener('click', async () => {
    state.loc = Number(b.dataset.loc);
    state.detail = await api(`/api/location/${state.loc}`);
    renderLocbar(); render();
  }));
}

function setTab(t) {
  state.tab = t;
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === t));
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `view-${t}`; });
  render();
}

function render() {
  const views = { lage: renderLage, prognose: renderPrognose, nachrichten: renderNews, verlauf: renderVerlauf, quellen: renderQuellen, einstellungen: renderSettings };
  views[state.tab]?.();
}

// ------------------------------------------------------------------ Lage
function staleBanner(a) {
  if (!a) return '<div class="stale-banner"><strong>Noch keine Bewertung</strong>Die ersten Daten werden abgerufen. Bis dahin gilt keine Entwarnung.</div>';
  const age = (Date.now() - Date.parse(a.createdAt)) / 60000;
  const issues = [...(a.dataIssues || [])];
  if (age > 45) issues.unshift(`Letzte Bewertung ${rel(a.createdAt)}`);
  if (!issues.length) return '';
  return `<div class="stale-banner" role="alert"><strong>⚠ Daten fehlen oder sind veraltet – Bewertung eingeschränkt, keine Entwarnung ableiten</strong>${issues.map(esc).join(' · ')}</div>`;
}

function renderLage() {
  const el = $('#view-lage');
  const d = state.detail; const a = d?.assessment;
  if (!d) { el.innerHTML = '<div class="card empty">Kein Einsatzgebiet ausgewählt.</div>'; return; }
  const lvl = a?.level || 'none';
  const next = a?.next;
  const cur = a?.current;
  const nc = a?.nowcast;
  el.innerHTML = `
    ${staleBanner(a)}
    <div class="card status lvl-${lvl}">
      <div class="head">${ICON[lvl] || ''}<div><div class="level">${a ? `${LV[lvl].name} – ${LV[lvl].text}` : 'Keine Bewertung'}</div>
        <div class="muted small">${esc(d.location.name)} · bewertet ${a ? rel(a.createdAt) : '–'}</div></div></div>
      <p>${esc(a?.summary || '')}</p>
    </div>
    <div class="facts">
      <div class="card fact"><div class="k">Nächstes relevantes Ereignis</div><div class="v">${next ? esc(HZ[next.hazard] || next.label) : 'keins'}</div><div class="d">${next ? `${fTime(next.start)} · ${chip(next.level)}` : 'in 7 Tagen nicht erkannt'}</div></div>
      <div class="card fact"><div class="k">Voraussichtlicher Gefahrenbeginn (≥ Orange)</div><div class="v">${a?.dangerStart ? fTime(a.dangerStart) : '–'}</div><div class="d">${a?.dangerStart ? rel(a.dangerStart).replace('vor -', 'in ') : 'keine Gefahr ≥ Orange'}</div></div>
      <div class="card fact"><div class="k">Gemessen <span class="tag">Station</span></div><div class="v">${cur ? `${n1(cur.temp)} °C` : '<span class="tag-stale">keine aktuelle Messung</span>'}</div><div class="d">${cur ? `Taupunkt ${n1(cur.dew)} °C · ${n1(cur.precip60)} mm/h · ${esc(cur.station || '')} (${fDateTime(cur.timestamp)})` : ''}</div></div>
      <div class="card fact"><div class="k">Radar 2 h <span class="tag">Nowcast</span></div><div class="v">${nc ? (nc.raining ? 'Niederschlag jetzt' : nc.expected ? `in ca. ${nc.minutes} min` : 'trocken') : '<span class="tag-stale">keine Daten</span>'}</div><div class="d">${nc ? `Umkreis ${nc.radiusKm} km · max. ${n1(nc.maxMmPerH)} mm/h` : ''}</div></div>
    </div>
    <div class="grid2">
      <div class="card"><h2>Erkannte Gefahren</h2>${hazardList(a)}</div>
      <div class="card"><h2>Amtliche DWD-Warnungen</h2>${warningList(d.warnings)}</div>
    </div>
    <div class="card"><div class="card-head"><h2>Stündliche Prognose – 48 h</h2>${segHourly()}</div>${hourlyBlock(a)}</div>
    <div class="grid2">
      <div class="card"><h2>Relevante Prognoseänderungen</h2>${changeList(d.changes.slice(0, 8))}</div>
      <div class="card"><h2>Regionale Nachrichtenlage</h2><div id="news-mini" class="empty">Lade…</div></div>
    </div>`;
  bindHourly(a);
  api('/api/news?hours=48').then((r) => { const x = $('#news-mini'); if (x) x.outerHTML = `<div>${newsList(r.news.filter((n) => n.temporal !== 'irrelevant').slice(0, 5))}</div>`; }).catch(() => {});
}

function hazardList(a) {
  if (!a) return '<div class="empty">–</div>';
  const items = [
    ...(a.measured || []).map((m) => ({ ...m, label: HZ[m.hazard] || m.hazard, kind: 'measured' })),
    ...a.hazards.filter((h) => h.level !== 'green'),
  ];
  if (!items.length) return '<div class="empty">Keine winterdienstrelevante Gefahr in den Modellen erkannt.</div>';
  return `<div class="list">${items.map((h) => `
    <div class="row">
      <div class="line1">${chip(h.level)} <h3>${esc(h.label)}</h3> <span class="tag">${h.kind === 'measured' ? 'gemessen' : 'abgeleitet aus Prognose'}</span></div>
      ${h.kind === 'measured' ? `<div class="meta">${esc(h.reason)}</div>` : `
      <div class="meta">Beginn ${fTime(h.start)}${h.end ? ` – ${fTime(h.end)}` : ''} · ${h.agreement.detect}/${h.agreement.available} Modellfamilien · Sicherheit <b>${h.confidence}</b>${h.agreement.mosmix ? ' · MOSMIX bestätigt' : ''}${h.snow ? ` · Schnee 24 h: ${n1(h.snow.median24)} cm (${n1(h.snow.min24)}–${n1(h.snow.max24)})` : ''}</div>
      <details><summary>Begründung und Modelle</summary><ul>${h.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}${h.agreement.missing.length ? `<li>Kein Signal: ${esc(h.agreement.missing.join(', '))}</li>` : ''}${(h.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>`}
    </div>`).join('')}</div>`;
}

function warningList(ws) {
  if (!ws?.length) return '<div class="empty">Keine aktiven amtlichen Warnungen.</div>';
  return `<div class="list">${ws.map((w) => `
    <div class="row"><div class="line1">${chip(w.level, w.level === 'green' ? 'nicht winterrelevant' : undefined)} <h3>${esc(w.event)}</h3></div>
    <div class="meta">${fTime(w.onset)} – ${w.expires ? fTime(w.expires) : 'offen'} · ${esc(w.source)}</div>
    <details><summary>${esc(w.headline)}</summary><ul><li>${esc(w.description)}</li>${w.instruction ? `<li>${esc(w.instruction)}</li>` : ''}</ul></details></div>`).join('')}</div>`;
}

function changeList(cs) {
  if (!cs?.length) return '<div class="empty">Keine Änderungen erfasst.</div>';
  return `<div class="list">${cs.map((c) => `
    <div class="row"><div class="line1">${chip(c.level, KIND[c.kind] || c.kind)} <b>${esc(c.title)}</b></div>
    <div class="meta">${fDateTime(c.created_at)} · ${esc(c.detail || '')}${c.payload?.delta ? ` · ${esc(c.payload.delta)}` : ''}</div></div>`).join('')}</div>`;
}

function newsList(ns) {
  if (!ns?.length) return '<div class="empty">Keine winterdienstrelevanten Meldungen in den letzten Tagen.</div>';
  return `<div class="list">${ns.map((n) => `
    <div class="row"><div class="line1"><span class="tag">${esc(TEMPORAL[n.temporal] || n.temporal)}</span> <a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a></div>
    <div class="meta">${esc(n.source)} · ${n.published_at ? fDateTime(n.published_at) : 'ohne Datum'}${n.regions.length ? ` · ${esc(n.regions.join(', '))}` : ''}${n.summary ? `<br>${n.ai ? '<span class="tag">KI</span> ' : ''}${esc(n.summary)}` : ''}</div></div>`).join('')}</div>`;
}

// ------------------------------------------------------------------ Stündliche Prognose (Diagramm + Tabelle)
const segHourly = () => `<div class="seg" role="group" aria-label="Darstellung"><button data-hm="chart" class="${state.hourlyMode === 'chart' ? 'on' : ''}">Diagramm</button><button data-hm="table" class="${state.hourlyMode === 'table' ? 'on' : ''}">Tabelle</button></div>`;

function hourlyBlock(a) {
  if (!a?.hourly?.length || !a.hourly.some((r) => r.temp !== null)) return '<div class="stale-banner">Keine Modelldaten für die nächsten 48 h verfügbar.</div>';
  if (state.hourlyMode === 'table') {
    return `<div class="scroll"><table><thead><tr><th>Zeit</th><th class="num">Temp. °C</th><th class="num">Spanne</th><th class="num">Boden °C</th><th class="num">Taupunkt</th><th class="num">Niederschl. mm</th><th class="num">Schnee cm</th><th>Gefahren</th></tr></thead><tbody>
      ${a.hourly.map((r) => `<tr><td>${fTime(r.time)}</td><td class="num">${n1(r.temp)}</td><td class="num">${n1(r.tempMin)} … ${n1(r.tempMax)}</td><td class="num">${n1(r.ground)}</td><td class="num">${n1(r.dew)}</td><td class="num">${n1(r.precip)}</td><td class="num">${n1(r.snow)}</td><td>${r.hazards.map((h) => esc(HZ[h] || h)).join(', ')}</td></tr>`).join('')}
    </tbody></table></div>`;
  }
  return `
    <div class="legend"><span><i style="background:var(--series-1)"></i>Temperatur (Median der Modellfamilien)</span><span><i class="sw" style="background:var(--series-1);opacity:.25"></i>Modellspanne</span><span><i style="background:var(--series-2)"></i>Boden-/Oberflächentemp. (Modell)</span><span><i style="background:var(--text-2)"></i>0 °C</span></div>
    <div class="chart-wrap" id="hourly-chart"></div>
    <div class="legend"><span><i class="sw" style="background:var(--series-1)"></i>Regen/Niederschlag mm/h</span><span><i class="sw" style="background:var(--series-3)"></i>Schnee cm/h</span><span class="muted">Leiste: abgeleitete Gefahr je Stunde</span></div>`;
}

const HZ_LEVEL = { snow: 'orange', freezing_rain: 'red', freezing_wet: 'orange', refreeze: 'orange', hoarfrost: 'orange', ground_frost: 'yellow', temp_drop: 'yellow', zero_crossing: 'yellow' };
const LVL_IDX = { green: 0, yellow: 1, orange: 2, red: 3 };

function bindHourly(a) {
  document.querySelectorAll('[data-hm]').forEach((b) => b.addEventListener('click', () => { state.hourlyMode = b.dataset.hm; render(); }));
  const host = $('#hourly-chart');
  if (!host) return;
  const rows = a.hourly;
  const W = Math.max(320, host.clientWidth || 600);
  const L = 34; const R = 8; const Ht = 170; const Hp = 70; const Hz = 12; const gap = 14;
  const H = Ht + gap + Hz + 6 + Hp + 22;
  const x = (i) => L + (i + 0.5) * ((W - L - R) / rows.length);
  const bw = Math.max(2, (W - L - R) / rows.length - 2);
  const temps = rows.flatMap((r) => [r.tempMin, r.tempMax, r.ground]).filter((v) => v !== null);
  let lo = Math.floor(Math.min(-2, ...temps) - 1); let hi = Math.ceil(Math.max(3, ...temps) + 1);
  const yT = (v) => 8 + (hi - v) / (hi - lo) * (Ht - 16);
  const pMax = Math.max(1, ...rows.map((r) => Math.max(r.precip || 0, r.snow || 0)));
  const pTop = Ht + gap + Hz + 6;
  const yP = (v) => pTop + Hp - (v / pMax) * Hp;
  const path = (key) => rows.map((r, i) => (r[key] === null ? null : `${x(i).toFixed(1)},${yT(r[key]).toFixed(1)}`)).reduce((acc, p) => { if (p === null) { acc.push(''); return acc; } acc[acc.length - 1] += (acc[acc.length - 1] ? ' L' : 'M') + p; return acc; }, ['']).filter(Boolean).join(' ');
  const band = (() => {
    const up = rows.map((r, i) => (r.tempMax === null ? null : `${x(i).toFixed(1)},${yT(r.tempMax).toFixed(1)}`)).filter(Boolean);
    const dn = rows.map((r, i) => (r.tempMin === null ? null : `${x(i).toFixed(1)},${yT(r.tempMin).toFixed(1)}`)).filter(Boolean).reverse();
    return up.length ? `M${up.join(' L')} L${dn.join(' L')} Z` : '';
  })();
  const ticks = []; const step = hi - lo > 12 ? 4 : 2;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const svg = [`<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Temperatur und Niederschlag der nächsten 48 Stunden">`];
  for (const v of ticks) svg.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${yT(v)}" y2="${yT(v)}"/><text x="${L - 6}" y="${yT(v) + 4}" text-anchor="end">${v}°</text>`);
  svg.push(`<line class="zero" x1="${L}" x2="${W - R}" y1="${yT(0)}" y2="${yT(0)}"/>`);
  svg.push(`<path class="band" d="${band}"/><path class="gline" d="${path('ground')}"/><path class="tline" d="${path('temp')}"/>`);
  // Gefahrenleiste
  rows.forEach((r, i) => {
    const l = r.hazards.reduce((m, h) => (LVL_IDX[HZ_LEVEL[h] || 'yellow'] > LVL_IDX[m] ? HZ_LEVEL[h] || 'yellow' : m), 'green');
    if (r.hazards.length) svg.push(`<rect x="${x(i) - bw / 2}" y="${Ht + gap}" width="${bw}" height="${Hz}" rx="2" fill="var(--s-${l})"/>`);
  });
  // Niederschlag (eigene Achse, eigenes Diagramm)
  svg.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${pTop + Hp}" y2="${pTop + Hp}"/><text x="${L - 6}" y="${pTop + 8}" text-anchor="end">${n1(pMax)}</text><text x="${L - 6}" y="${pTop + Hp}" text-anchor="end">0</text>`);
  rows.forEach((r, i) => {
    const s = r.snow || 0; const p = Math.max(0, (r.precip || 0));
    const isSnow = s >= 0.05;
    const v = isSnow ? s : p;
    if (v > 0.01) svg.push(`<rect class="${isSnow ? 'snow' : 'rain'}" x="${x(i) - bw / 2}" y="${yP(v)}" width="${bw}" height="${Math.max(1, pTop + Hp - yP(v))}" rx="2"/>`);
  });
  rows.forEach((r, i) => { if (i % 6 === 0) svg.push(`<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${fHour(r.time)}</text>`); if (fHour(r.time) === '00' && i) svg.push(`<line class="grid" x1="${x(i) - (W - L - R) / rows.length / 2}" x2="${x(i) - (W - L - R) / rows.length / 2}" y1="4" y2="${H - 20}"/>`); });
  svg.push(`<line class="xh" id="xh" x1="0" x2="0" y1="4" y2="${H - 20}" visibility="hidden"/>`);
  svg.push(`<rect id="hit" x="${L}" y="0" width="${W - L - R}" height="${H - 18}" fill="transparent"/>`);
  svg.push('</svg>');
  host.innerHTML = svg.join('');
  const tip = $('#tooltip'); const xh = $('#xh', host); const hit = $('#hit', host); const svgEl = $('svg', host);
  const move = (ev) => {
    const pt = svgEl.getBoundingClientRect();
    const px = (ev.clientX - pt.left) * (W / pt.width);
    const i = Math.max(0, Math.min(rows.length - 1, Math.floor((px - L) / ((W - L - R) / rows.length))));
    const r = rows[i];
    xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible');
    const FAM = { dwd: 'DWD ICON', ecmwf: 'ECMWF/KNMI', noaa: 'NOAA GFS', meteofrance: 'Météo-France', ukmo: 'UK Met Office' };
    const fam = Object.entries(r.perFamily || {}).map(([f, v]) => `${esc(FAM[f] || f)}: ${n1(v)} °C`).join('<br>');
    tip.innerHTML = `<b>${fTime(r.time)}</b>Temperatur ${n1(r.temp)} °C (${n1(r.tempMin)} … ${n1(r.tempMax)})<br>Boden/Oberfl. ${n1(r.ground)} °C · Taupunkt ${n1(r.dew)} °C<br>Niederschlag ${n1(r.precip)} mm · Schnee ${n1(r.snow)} cm${r.mosmixTemp !== null ? `<br>MOSMIX ${n1(r.mosmixTemp)} °C` : ''}${r.hazards.length ? `<br><b>${r.hazards.map((h) => esc(HZ[h] || h)).join(', ')}</b>` : ''}<br><span class="muted">${fam}</span>`;
    tip.hidden = false;
    const tx = Math.min(window.innerWidth - 270, ev.clientX + 14);
    tip.style.left = `${Math.max(4, tx)}px`; tip.style.top = `${Math.max(4, ev.clientY - 20)}px`;
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); });
}

// ------------------------------------------------------------------ Prognose: 7 Tage + Modellvergleich
function renderPrognose() {
  const el = $('#view-prognose');
  const a = state.detail?.assessment;
  if (!a) { el.innerHTML = staleBanner(null); return; }
  const days = a.daily || [];
  const lo = Math.min(-5, ...days.map((d) => d.tMinLow ?? 0)); const hi = Math.max(10, ...days.map((d) => d.tMax ?? 0));
  const px = (v) => ((v - lo) / (hi - lo)) * 100;
  el.innerHTML = `
    ${staleBanner(a)}
    <div class="card"><h2>Sieben-Tage-Ausblick <span class="tag">Median der Modellfamilien</span></h2>
      <div class="days">${days.map((d) => `
        <div class="day"><div><b>${fDay(d.day)}</b><br>${chip(d.level)}</div>
          <div><div class="rng"><span data-l="${px(d.tMin ?? 0)}" data-w="${Math.max(1, px(d.tMax ?? 0) - px(d.tMin ?? 0))}"></span><i class="zl" data-z="${px(0)}"></i></div>
          <div class="small muted">${n1(d.tMin)} … ${n1(d.tMax)} °C (tiefster Modellwert ${n1(d.tMinLow)} °C) · ${d.hazards.map((h) => esc(HZ[h] || h)).join(', ') || 'keine Gefahr'}</div></div>
          <div class="small amt">${n1(d.precip)} mm<br>${d.snow > 0 || d.snowMax > 0 ? `${n1(d.snow)} cm Schnee${d.snowMax > d.snow ? ` (bis ${n1(d.snowMax)})` : ''}` : ''}</div></div>`).join('')}</div>
      <p class="small muted">Ab Tag 4 nimmt die Vorhersagegüte deutlich ab; Gefahren > 72 h werden höchstens als „Gelb – beobachten“ eingestuft.</p>
    </div>
    <div class="card"><h2>Vergleich der Wettermodelle (nächste 48 h)</h2>
      ${modelMatrix(a.models)}
      <p class="small muted">Modelle derselben Familie (z. B. ICON-D2 und ICON-EU, HARMONIE mit IFS-Randwerten) zählen nicht als unabhängige Bestätigung. MOSMIX (Station ${esc(a.mosmixStation || '–')}) ist eine statistische Nachbearbeitung von ICON und IFS und wird nur als Zusatzhinweis gewertet.</p>
    </div>`;
  el.querySelectorAll('.rng span').forEach((s) => { s.style.left = `${s.dataset.l}%`; s.style.width = `${s.dataset.w}%`; });
  el.querySelectorAll('.rng .zl').forEach((s) => { s.style.left = `${s.dataset.z}%`; });
}

function modelMatrix(models) {
  const order = ['freezing_rain', 'snow', 'freezing_wet', 'refreeze', 'hoarfrost', 'ground_frost', 'temp_drop', 'zero_crossing'];
  const cols = order.filter((h) => models.some((m) => m.hazards.some((x) => x.hazard === h)));
  const sh = (iso) => fmt(iso, { weekday: 'short', hour: '2-digit' }).replace(' Uhr', '');
  return `<div class="scroll"><table><thead><tr><th>Modell</th><th class="num">Min °C</th><th class="num">Max °C</th><th class="num">Niederschl. mm</th><th class="num">Schnee cm</th>${cols.map((h) => `<th>${esc(HZ[h])}</th>`).join('')}<th>Daten bis</th></tr></thead><tbody>
    ${models.map((m) => `<tr><td><b>${esc(m.label)}</b> <span class="muted">${esc(m.provider)}</span><br><span class="muted small">Familie ${esc(m.family)} · ${esc(m.res)}</span>${m.note ? `<br><span class="muted small">${esc(m.note)}</span>` : ''}</td>
      <td class="num">${n1(m.minT)}</td><td class="num">${n1(m.maxT)}</td><td class="num">${n1(m.precip)}</td><td class="num">${m.snow === null ? '–' : n1(m.snow)}</td>
      ${cols.map((h) => { const x = m.hazards.find((y) => y.hazard === h); return `<td>${x ? `<b>ab ${esc(sh(x.start))}</b>` : '<span class="muted">–</span>'}</td>`; }).join('')}
      <td class="small">${fDateTime(m.validUntil)}</td></tr>`).join('')}
  </tbody></table></div><p class="small muted">Zellen: frühester Beginn der Gefahr im jeweiligen Modell (48 h). „–“ = kein Signal.</p>`;
}

// ------------------------------------------------------------------ Nachrichten
async function renderNews() {
  const el = $('#view-nachrichten');
  el.innerHTML = '<div class="card empty">Lade…</div>';
  const r = await api('/api/news?hours=120');
  const groups = { current: [], future: [], past: [] };
  const seen = new Set();
  for (const n of r.news) {
    if (n.temporal === 'irrelevant') continue;
    if (seen.has(n.cluster)) { const g = Object.values(groups).flat().find((x) => x.cluster === n.cluster); if (g) (g.dups ||= []).push(n); continue; }
    seen.add(n.cluster); (groups[n.temporal] || groups.current).push(n);
  }
  const block = (title, list) => `<div class="card"><h2>${title}</h2>${list.length ? `<div class="list">${list.map((n) => `
    <div class="row"><div class="line1"><a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a></div>
    <div class="meta">${esc(n.source)} · ${n.published_at ? fDateTime(n.published_at) : 'ohne Datum'}${n.regions.length ? ` · ${esc(n.regions.join(', '))}` : ''}${n.cluster.startsWith('dwd:') ? ' · <span class="tag">beruht auf DWD-Warnung</span>' : ''}
    ${n.summary ? `<br>${n.ai ? '<span class="tag">KI-Zusammenfassung</span> ' : ''}${esc(n.summary)}` : ''}
    ${n.dups?.length ? `<br>Auch berichtet von: ${n.dups.map((d) => `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.source)}</a>`).join(', ')}` : ''}</div></div>`).join('')}</div>` : '<div class="empty">Keine Meldungen.</div>'}</div>`;
  el.innerHTML = `<div class="note">Nachrichten sind <b>ergänzende Lageinformation</b> aus öffentlichen Feeds (nur Überschrift, Quelle, Datum, Link). Sie verändern die Warnstufe nicht und lösen keine Benachrichtigung aus.</div>
    ${block('Aktuelle Lage', groups.current)}${block('Angekündigt', groups.future)}${block('Vergangene Ereignisse', groups.past)}`;
}

// ------------------------------------------------------------------ Verlauf
async function renderVerlauf() {
  const el = $('#view-verlauf');
  const d = state.detail;
  const h = await api('/api/history');
  const lh = d?.levelHistory || [];
  const strip = lh.length ? (() => {
    const W = 600; const n = lh.length;
    return `<svg class="chart" viewBox="0 0 ${W} 40" role="img" aria-label="Warnstufen der letzten 7 Tage">${lh.map((x, i) => `<rect x="${(i / n) * W}" y="4" width="${Math.max(1, W / n)}" height="20" fill="var(--s-${x.level})" ${x.complete ? '' : 'opacity=".45"'}/>`).join('')}<text x="0" y="38">${fDateTime(lh[0].created_at)}</text><text x="${W}" y="38" text-anchor="end">jetzt</text></svg><p class="small muted">Blasse Abschnitte: Bewertung mit unvollständiger Datenlage.</p>`;
  })() : '<div class="empty">Noch kein Verlauf.</div>';
  el.innerHTML = `
    <div class="card"><h2>Warnstufen-Verlauf ${esc(d?.location.name || '')} (7 Tage)</h2>${strip}</div>
    <div class="grid2">
      <div class="card"><h2>Prognoseänderungen (alle Orte)</h2>${changeList(h.changes.slice(0, 40))}</div>
      <div class="card"><h2>Gesendete Benachrichtigungen</h2>${h.notifications.length ? `<div class="list">${h.notifications.slice(0, 40).map((x) => `
        <div class="row"><div class="line1">${chip(x.level, x.status === 'sent' ? 'gesendet' : x.status === 'deferred' ? 'Nachtruhe' : x.status === 'no_channel' ? 'kein Kanal' : x.status)} <span class="muted small">${fDateTime(x.created_at)} · ${esc(x.channels || '')}</span></div>
        <details><summary>${esc(x.text.split('\n')[0].slice(0, 120))}</summary><pre class="mono" style="white-space:pre-wrap">${esc(x.text)}</pre></details>${x.error ? `<div class="msg err">${esc(x.error)}</div>` : ''}</div>`).join('')}</div>` : '<div class="empty">Noch keine Benachrichtigungen.</div>'}</div>
    </div>
    <div class="card"><h2>Amtliche Warnungen – Historie</h2>${(d?.warningHistory || []).length ? `<div class="scroll"><table><thead><tr><th>Ereignis</th><th>Gültig</th><th>Stufe</th><th>Erstmals gesehen</th><th>Beendet</th></tr></thead><tbody>${d.warningHistory.map((w) => `<tr><td>${esc(w.event)}</td><td>${fDateTime(w.onset)} – ${w.expires ? fDateTime(w.expires) : 'offen'}</td><td>${chip(w.level)}</td><td>${fDateTime(w.first_seen)}</td><td>${w.ended_at ? fDateTime(w.ended_at) : 'aktiv'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Keine Warnungen erfasst.</div>'}</div>`;
}

// ------------------------------------------------------------------ Quellen
async function renderQuellen() {
  const el = $('#view-quellen');
  const s = await api('/api/sources');
  const label = { warnings: 'DWD-Warnungen (WFS, Ersatz: Bright Sky)', observations: 'DWD-Stationsmessung (Bright Sky)', radar: 'DWD-Radar RV (Bright Sky)', models: 'Open-Meteo Multi-Modell', mosmix: 'DWD MOSMIX + Messreihe (Bright Sky)', news: 'Nachrichtenmonitor gesamt' };
  const main = s.status.filter((r) => !r.source.includes(':'));
  const sub = s.status.filter((r) => r.source.includes(':'));
  const row = (r) => `<tr><td>${esc(label[r.source] || r.source)}${r.location ? `<br><span class="muted">${esc(r.location)}</span>` : ''}</td><td>${r.stale ? '<span class="tag-stale">veraltet / fehlt</span>' : chip('green', 'aktuell')}</td><td>${r.last_success ? `${fDateTime(r.last_success)}<br><span class="muted">${rel(r.last_success)}</span>` : 'nie'}</td><td class="num">${r.consecutive_failures}</td><td class="small">${esc(r.last_error || '')}</td></tr>`;
  el.innerHTML = `
    <div class="card"><h2>Status der Datenquellen</h2><div class="scroll"><table><thead><tr><th>Quelle</th><th>Zustand</th><th>Letzte erfolgreiche Aktualisierung</th><th class="num">Fehler in Folge</th><th>Letzter Fehler</th></tr></thead><tbody>${main.map(row).join('') || '<tr><td colspan="5" class="empty">Noch keine Abrufe.</td></tr>'}</tbody></table></div>
      <p class="small muted">Abrufintervalle: Warnungen ${s.intervals.warnings} min · Radar ${s.intervals.radar} min · Messungen ${s.intervals.observations} min · Modelle ${s.intervals.models} min · MOSMIX ${s.intervals.mosmix} min · Nachrichten ${s.intervals.news} min.</p></div>
    <div class="card"><h2>Nachrichten- und Verkehrsquellen</h2><div class="scroll"><table><thead><tr><th>Feed</th><th>Zustand</th><th>Letzter Erfolg</th><th class="num">Fehler</th><th>Letzter Fehler</th></tr></thead><tbody>${sub.map((r) => row({ ...r, source: (s.feeds.find((f) => `news:${f.id}` === r.source)?.name) || r.source })).join('') || '<tr><td colspan="5" class="empty">Noch keine Abrufe.</td></tr>'}</tbody></table></div></div>
    <div class="card"><h2>Wettermodelle</h2><div class="scroll"><table><thead><tr><th>Modell</th><th>Anbieter</th><th>Familie</th><th>Auflösung</th><th>Reichweite</th><th>Läufe</th></tr></thead><tbody>${Object.entries(s.models).map(([id, m]) => `<tr><td>${esc(m.label)} <span class="muted mono">${esc(id)}</span></td><td>${esc(m.provider)}</td><td>${esc(s.families[m.family] || m.family)}</td><td>${esc(m.res)}</td><td>${esc(m.range)}</td><td>${esc(m.runs)}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="note">Quellenangaben: Deutscher Wetterdienst (DWD Open Data, CC BY 4.0 / GeoNutzV) – Warnungen, Messungen, Radar, MOSMIX; Bright Sky (brightsky.dev); Open-Meteo.com (CC BY 4.0) mit Modellen von DWD, ECMWF, NOAA, Météo-France, KNMI, UK Met Office; Autobahn GmbH des Bundes; Nachrichten-Überschriften mit Link zur Originalquelle.</div>`;
}

// ------------------------------------------------------------------ Einstellungen
function renderSettings() {
  const el = $('#view-einstellungen');
  const o = state.overview; const s = o.settings;
  const lvOpt = (sel) => ['green', 'yellow', 'orange', 'red'].map((l) => `<option value="${l}" ${l === sel ? 'selected' : ''}>${LV[l].name}</option>`).join('');
  el.innerHTML = `
    <div class="card"><h2>Benachrichtigung</h2>
      <p class="small">Telegram: ${o.channels.telegram ? chip('green', 'eingerichtet') : chip('orange', 'nicht eingerichtet')} · ntfy: ${o.channels.ntfy ? chip('green', 'eingerichtet') : '<span class="muted">nicht eingerichtet</span>'} · KI-Nachrichtenauswertung: ${o.ai ? 'aktiv' : 'aus'}</p>
      <div class="note">Empfänger und Zugangsdaten werden ausschließlich serverseitig (Umgebungsvariablen) gespeichert. <b>Wichtig:</b> Push-Nachrichten können durch „Nicht stören“, Fokus-Modi oder Energiesparfunktionen unterdrückt werden. Für nächtliche Rot-Warnungen den Telegram-Chat bzw. die ntfy-App in den Geräteeinstellungen als Ausnahme zulassen.</div>
    </div>
    <div class="card"><h2>Verwaltung</h2>
      ${o.adminEnabled ? '' : '<div class="stale-banner">Die Verwaltung ist serverseitig gesperrt (ADMIN_TOKEN nicht gesetzt).</div>'}
      <div class="form"><label>Admin-Token (wird nur in diesem Browser gespeichert)<span class="inline"><input type="password" id="tok" value="${esc(adminToken())}" autocomplete="off" style="flex:1"><button class="btn" id="tok-save">Speichern</button></span></label><div id="tok-msg" class="msg"></div></div>
    </div>
    <div class="card"><h2>Einsatzgebiete</h2>
      <div class="list">${o.locations.map((l) => `<div class="row"><div class="line1"><b>${esc(l.name)}</b> <span class="muted small">${l.postcode || ''} · ${n1(l.lat)}, ${n1(l.lon)}</span> ${l.active ? chip(l.level || 'none', l.level ? LV[l.level].name : 'aktiv') : '<span class="tag">inaktiv</span>'}
        <span style="margin-left:auto"><button class="btn small" data-act="${l.id}" data-on="${l.active ? 0 : 1}">${l.active ? 'Deaktivieren' : 'Aktivieren'}</button> <button class="btn small" data-del="${l.id}">Löschen</button></span></div></div>`).join('')}</div>
      <div class="form" style="margin-top:12px">
        <label>Ort oder PLZ suchen<span class="inline"><input id="q" placeholder="z. B. Cremlingen oder 38162" style="flex:1"><button class="btn" id="q-go">Suchen</button></span></label>
        <div id="q-res"></div>
        <div class="inline"><label>Name<input id="nl-name"></label><label>Breite<input id="nl-lat" inputmode="decimal" size="8"></label><label>Länge<input id="nl-lon" inputmode="decimal" size="8"></label><button class="btn primary" id="nl-add">Hinzufügen</button></div>
        <div id="loc-msg" class="msg"></div>
      </div>
    </div>
    <div class="card"><h2>Warnschwellen</h2>
      <div class="form">
        <div class="inline"><label>Benachrichtigen ab<select id="s-min">${lvOpt(s.notifyMinLevel)}</select></label><label>Nachts nur ab<select id="s-night">${lvOpt(s.nightMinLevel)}</select></label>
          <label>Nachtruhe<select id="s-q"><option value="1" ${s.quietHours.enabled ? 'selected' : ''}>an</option><option value="0" ${s.quietHours.enabled ? '' : 'selected'}>aus</option></select></label><label>von<input id="s-qs" type="number" min="0" max="23" value="${s.quietHours.start}" size="3"></label><label>bis<input id="s-qe" type="number" min="0" max="23" value="${s.quietHours.end}" size="3"></label></div>
        <label>Bei Gelb trotzdem melden für<span class="inline">${['snow', 'freezing_rain', 'freezing_wet', 'hoarfrost', 'refreeze', 'ground_frost'].map((h) => `<label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="s-y" value="${h}" ${s.notifyYellowHazards.includes(h) ? 'checked' : ''}>${HZ[h]}</label>`).join('')}</span></label>
        <div class="inline">
          <label>Schnee Orange ab (cm/24 h)<input id="s-so" type="number" step="0.1" value="${s.snowOrangeCm24h}" size="5"></label>
          <label>Schnee Rot ab (cm/12 h)<input id="s-sr" type="number" step="0.1" value="${s.snowRedCm12h}" size="5"></label>
          <label>Frostgrenze (°C)<input id="s-fr" type="number" step="0.1" value="${s.frostThresholdC}" size="5"></label>
          <label>Wiederholsperre (h)<input id="s-cd" type="number" value="${s.cooldownHours}" size="4"></label>
          <label>Beginn vorgezogen ab (h)<input id="s-eh" type="number" value="${s.earlierStartHours}" size="4"></label>
          <label>Mehr Schnee ab (cm)<input id="s-si" type="number" step="0.1" value="${s.snowIncreaseCm}" size="4"></label>
          <label>Kälter ab (K)<input id="s-td" type="number" step="0.1" value="${s.tempDropK}" size="4"></label>
          <label>Tageszusammenfassung (Uhr, −1 = aus)<input id="s-ds" type="number" min="-1" max="23" value="${s.dailySummaryHour}" size="4"></label>
        </div>
        <div class="inline"><button class="btn primary" id="s-save">Schwellen speichern</button><button class="btn" id="t-send">Testnachricht senden</button></div>
        <div id="s-msg" class="msg"></div>
      </div>
    </div>`;
  const msg = (id, text, err) => { const m = $(id); m.textContent = text; m.className = `msg${err ? ' err' : ''}`; };
  $('#tok-save').onclick = () => { localStorage.setItem('wd-admin-token', $('#tok').value.trim()); msg('#tok-msg', 'Gespeichert.'); };
  $('#q-go').onclick = async () => {
    try {
      const r = await api(`/api/admin/geocode?q=${encodeURIComponent($('#q').value)}`);
      $('#q-res').innerHTML = r.results.map((x, i) => `<button class="btn small" data-g="${i}">${esc(x.name)} <span class="muted">${esc(x.admin)} ${esc(x.postcode || '')}</span></button>`).join(' ') || '<span class="muted">Nichts gefunden.</span>';
      $('#q-res').querySelectorAll('[data-g]').forEach((b) => b.onclick = () => { const g = r.results[b.dataset.g]; $('#nl-name').value = g.name; $('#nl-lat').value = g.lat; $('#nl-lon').value = g.lon; });
    } catch (e) { msg('#loc-msg', e.message, true); }
  };
  $('#nl-add').onclick = async () => {
    try { await api('/api/admin/locations', { method: 'POST', body: JSON.stringify({ name: $('#nl-name').value, lat: Number($('#nl-lat').value.replace(',', '.')), lon: Number($('#nl-lon').value.replace(',', '.')) }) }); msg('#loc-msg', 'Ort angelegt – Daten werden abgerufen.'); await load(); } catch (e) { msg('#loc-msg', e.message, true); }
  };
  el.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => { try { await api(`/api/admin/locations/${b.dataset.act}`, { method: 'PATCH', body: JSON.stringify({ active: b.dataset.on === '1' }) }); await load(); } catch (e) { msg('#loc-msg', e.message, true); } });
  el.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { if (!confirm('Ort wirklich löschen?')) return; try { await api(`/api/admin/locations/${b.dataset.del}`, { method: 'DELETE' }); await load(); } catch (e) { msg('#loc-msg', e.message, true); } });
  $('#s-save').onclick = async () => {
    const v = (id) => Number($(id).value);
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({
        notifyMinLevel: $('#s-min').value, nightMinLevel: $('#s-night').value,
        quietHours: { enabled: $('#s-q').value === '1', start: v('#s-qs'), end: v('#s-qe') },
        notifyYellowHazards: [...el.querySelectorAll('.s-y:checked')].map((c) => c.value),
        snowOrangeCm24h: v('#s-so'), snowRedCm12h: v('#s-sr'), frostThresholdC: v('#s-fr'), cooldownHours: v('#s-cd'),
        earlierStartHours: v('#s-eh'), snowIncreaseCm: v('#s-si'), tempDropK: v('#s-td'), dailySummaryHour: v('#s-ds'),
      }) });
      msg('#s-msg', 'Gespeichert – gilt ab der nächsten Bewertung.'); await load();
    } catch (e) { msg('#s-msg', e.message, true); }
  };
  $('#t-send').onclick = async () => { try { const r = await api('/api/admin/test-notification', { method: 'POST' }); msg('#s-msg', r.status === 'sent' ? 'Testnachricht gesendet.' : `Status: ${r.status}`, r.status !== 'sent'); } catch (e) { msg('#s-msg', e.message, true); } };
}

// ------------------------------------------------------------------ Start
document.querySelectorAll('.tabs a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); history.replaceState(null, '', `#${a.dataset.tab}`); setTab(a.dataset.tab); }));
const initial = (location.hash.match(/^#(lage|prognose|nachrichten|verlauf|quellen|einstellungen)/) || [])[1] || 'lage';
setTab(initial);
load();
window.addEventListener('hashchange', () => {
  const t = (location.hash.match(/^#(lage|prognose|nachrichten|verlauf|quellen|einstellungen)/) || [])[1];
  if (t && t !== state.tab) setTab(t);
  if (/loc-\d+/.test(location.hash)) { setTab('lage'); load(); }
});
setInterval(load, 60_000);
let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (state.tab === 'lage') render(); }, 200); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
