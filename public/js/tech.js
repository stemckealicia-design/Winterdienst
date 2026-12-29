// Technische Bereiche: Verlauf (inkl. Rückmeldungen und Berichte), Datenquellen und Einstellungen.
// Bewusst nüchtern gehalten und nur über das Menü oben rechts erreichbar.
import { $, $$, esc, api, n1, fDmHm, fWdHm, fHour, fDay, ago, LV, LEVELS, glyph, badge, HZ, KIND, adminToken } from './util.js';

const H = 3600e3;
let S; let load; let pageHead; let warnIco;
export function initTech(ctx) { ({ S, load, pageHead, warnIco } = ctx); }

// ------------------------------------------------------------------ Auswertung Prognose ↔ Messung (aus dem Archiv)
const EV_SRC = { app: 'Eigene Bewertung', mosmix: 'DWD MOSMIX', metno: 'MET Norway' };
const EV_RES = {
  hit: ['Frost erkannt', ''], none: ['frostfrei, korrekt', ''],
  miss: ['Frost verpasst', 'warn'], false: ['Fehlalarm', 'm'],
};
const kTxt = (b) => (b === null || b === undefined ? '–' : b === 0 ? '±0 K' : `${b > 0 ? '+' : '−'}${n1(Math.abs(b))} K`);
const pTxt = (v) => (v === null || v === undefined ? '–' : `${v} %`);
function evalHTML(ev) {
  const name = S.ov.locations.find((l) => l.id === S.sel)?.name || '';
  const head = `<div class="sec-head"><h2>Prognose und Messung</h2><span class="mute">${esc(name)} · automatisch</span></div>`;
  const note = '<p class="note">Automatisch geprüft wird nur, was die Messstation misst: Lufttemperatur in 2 m und Niederschlag. Ob es tatsächlich glatt war, zeigen nur die Rückmeldungen unten; Boden- und Fahrbahntemperatur misst die Station nicht.</p>';
  if (!ev) return `<div class="sec">${head}<p class="empty">Auswertung derzeit nicht verfügbar.</p></div>`;
  const nights = ev.nights.filter((n) => n.measured);
  if (ev.observations.hours < 24 || !nights.length) return `<div class="sec">${head}<p class="empty">Das Archiv wird aufgebaut – erste Vergleiche nach etwa einem Tag, aussagekräftig nach einigen Frostnächten.</p>${note}</div>`;
  const fc = (f) => (f ? `${n1(f.min)}\u00a0°C${f.frostStart ? ` · ab ${esc(fHour(Date.parse(f.frostStart)))}\u00a0Uhr` : ''}` : '<span class="dim">–</span>');
  const rows = nights.slice(0, 10).map((n) => {
    const m = n.measured; const a = n.forecasts.app; const mo = n.forecasts.mosmix;
    const res = a?.result || mo?.result; const [rt, rc] = EV_RES[res] || ['–', ''];
    const diff = (a || mo)?.startDiffH;
    return `<tr><td data-l="Nacht"><b>${esc(fDay(n.date))}</b></td>
      <td data-l="Gemessen">${m.frostHours ? `${n1(m.min)}\u00a0°C · Frost ab ${esc(fHour(Date.parse(m.frostStart)))}\u00a0Uhr (${m.frostHours}\u00a0h)` : `frostfrei, min. ${n1(m.min)}\u00a0°C`}${m.wetColdHours ? ' <span class="tag warn">Niederschlag bei ≤ 1 °C</span>' : ''}${n.coverage < n.hoursTotal * 0.7 ? ' <span class="tag">lückenhaft</span>' : ''}</td>
      <td data-l="Eigene (17 Uhr)">${a ? `${badge(a.level)} ${fc(a)}` : '<span class="dim">–</span>'}</td>
      <td data-l="MOSMIX (17 Uhr)">${fc(mo)}</td>
      <td data-l="Ergebnis"><span class="tag ${rc}">${esc(rt)}</span>${diff ? `<div class="dim s">Beginn ${diff > 0 ? `${diff} h zu spät` : `${-diff} h zu früh`}</div>` : ''}</td></tr>`;
  }).join('');
  const srcRows = (lead) => Object.entries(ev.sources).filter(([, x]) => x.leads[lead]?.hours).map(([k, x]) => {
    const l = x.leads[lead];
    return `<tr><td>${esc(EV_SRC[k] || k)}</td><td class="n">${n1(l.mae)} K</td><td class="n">${esc(kTxt(l.bias))}</td><td class="n">${l.frostHours ? pTxt(l.frostDetected) : '–'}</td><td class="n">${pTxt(l.frostFalse)}</td><td class="n">${l.hours}</td></tr>`;
  }).join('');
  const tbl = (lead) => `<div class="scroll"><table><thead><tr><th>Quelle</th><th class="n">Ø Fehler</th><th class="n">Tendenz</th><th class="n">Frost erkannt</th><th class="n">Fehlalarm</th><th class="n">Std.</th></tr></thead><tbody>${srcRows(lead) || '<tr><td colspan="6" class="empty">Noch keine Werte.</td></tr>'}</tbody></table></div>`;
  return `<div class="sec">${head}<div class="grid">
    <div class="c7"><h3 class="sub-h">Nächte 18–9 Uhr: Prognose von 17 Uhr ↔ gemessen</h3>
      <div class="scroll"><table class="stack"><thead><tr><th>Nacht</th><th>Gemessen</th><th>Eigene (17 Uhr)</th><th>MOSMIX (17 Uhr)</th><th>Ergebnis</th></tr></thead><tbody>${rows}</tbody></table></div></div>
    <div class="c5"><h3 class="sub-h">Lufttemperatur, ${ev.days} Tage · 6–24 h im Voraus</h3>${tbl('6–24 h')}
      <details class="more"><summary>Andere Vorlaufzeiten</summary><p class="dim s">0–6 h</p>${tbl('0–6 h')}<p class="dim s">24–48 h</p>${tbl('24–48 h')}</details>
      <p class="note">Nächte: Frost = mindestens eine Stunde ≤ 0 °C gemessen. Tendenz: + Prognose zu warm, − zu kalt. Frost erkannt: Anteil der gemessenen Froststunden (≤ 0 °C), die vorhergesagt waren; Fehlalarm: vorhergesagte Froststunden ohne gemessenen Frost.</p></div>
  </div>${note}</div>`;
}

// ------------------------------------------------------------------ Ansicht: Verlauf (inkl. Rückmeldungen, Berichte)
const OUTCOME = { occurred: 'Gefahr eingetreten', not_occurred: 'Nicht eingetreten', earlier: 'Früher eingetreten', later: 'Später eingetreten', missed: 'Nicht erkannt' };
const NSTAT = { sent: 'gesendet', deferred: 'Nachtruhe', no_channel: 'kein Kanal', failed: 'Fehler', partial: 'teilweise' };
export async function vVerlauf() {
  const el = $('#v-verlauf');
  el.innerHTML = `<div class="wrap">${pageHead('Verlauf')}<p class="mute">Lade …</p></div>`;
  const locs = S.ov.locations.filter((l) => l.active);
  const [fb, rp, ev, ...dets] = await Promise.all([
    api('/api/feedback').catch(() => null), api('/api/reports').catch(() => ({ reports: [] })),
    S.sel ? api(`/api/evaluation?location=${S.sel}`).catch(() => null) : Promise.resolve(null),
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
    ${evalHTML(ev)}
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
export function htmlToText(s) {
  return String(s || '').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

// ------------------------------------------------------------------ Ansicht: Quellen
const SRC = { warnings: 'DWD-Warnungen', observations: 'DWD-Stationsmessung', radar: 'DWD-Radar am Ort', models: 'Open-Meteo Modelle', mosmix: 'DWD MOSMIX', mosmix_kmz: 'MOSMIX direkt (KMZ)', metno: 'MET Norway', region_radar: 'Radarbild Region', regionRadar: 'Radarbild Region', map_warnings: 'Warngebiete Karte', mapWarnings: 'Warngebiete Karte', autobahn: 'Autobahn GmbH' };
export async function vQuellen() {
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
  const modeName = { off: 'Kostenloser Basisbetrieb', selfhosted: 'Erweiterter Betrieb: eigene Open-Meteo-Instanz', commercial: 'Erweiterung: Open-Meteo mit Schlüssel', noncommercial: 'Open-Meteo ohne Schlüssel – nur Test' }[plan.mode] || plan.mode;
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
    ${stationsHTML(s)}
    ${omTestHTML(s)}
    <div class="sec"><div class="sec-head"><h2>Regionale Quellen und Nachrichten</h2></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Quelle</th><th>Zustand</th><th>Letzter Erfolg</th><th class="n">Fehler in Folge</th><th>Letzter Fehler</th></tr></thead><tbody>
      ${glob.map((r) => `<tr><td data-l="Quelle">${esc(SRC[r.source] || s.feeds.find((f) => `news:${f.id}` === r.source)?.name || r.source)}</td><td data-l="Zustand">${r.stale ? '<span class="tag warn">veraltet</span>' : '<span class="tag">aktuell</span>'}</td><td data-l="Letzter Erfolg">${r.last_success ? esc(ago(r.last_success)) : 'nie'}</td><td class="n" data-l="Fehler in Folge">${r.consecutive_failures}</td><td class="s" data-l="Letzter Fehler">${esc(r.last_error || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Noch keine Abrufe.</td></tr>'}</tbody></table></div></div>
    <div class="sec"><details class="more"><summary>Modellkatalog</summary><div class="scroll"><table class="stack"><thead><tr><th>Modell</th><th>Anbieter</th><th>Familie</th><th>Auflösung</th><th>Reichweite</th></tr></thead><tbody>${Object.entries(s.models).map(([id, m]) => `<tr><td data-l="Modell">${esc(m.label)} <span class="dim">${esc(id)}</span></td><td data-l="Anbieter">${esc(m.provider)}</td><td data-l="Familie">${esc(s.families[m.family] || m.family)}</td><td data-l="Auflösung">${esc(m.res)}</td><td data-l="Reichweite">${esc(m.range)}</td></tr>`).join('')}</tbody></table></div></details>
      <p class="note">Quellen: Deutscher Wetterdienst (DWD Open Data, CC BY 4.0) – Warnungen, Messungen, Radar, MOSMIX; Bright Sky (brightsky.dev); MET Norway (CC BY 4.0); Open-Meteo.com (CC BY 4.0${plan.mode === 'selfhosted' ? ', über eine eigene Instanz auf dem Server' : ', gewerblich nur mit Schlüssel oder eigener Instanz'}); Autobahn GmbH des Bundes; OpenStreetMap Nominatim (ODbL) für die Ortssuche; Nachrichten nur als Überschrift mit Link zur Originalquelle.</p></div>
  </div>`;
  bindOmTest(el, s);
}

// Machbarkeitstest eigene Open-Meteo-Instanz (läuft auf dem Server, gestartet über den Update-Agenten)
const MB = (v) => (v === null || v === undefined ? '–' : v >= 1000 ? `${n1(v / 1000, 1)} GB` : `${n1(v, 0)} MB`);
function omVerdict(r, s) {
  const x = r.summary; if (!x) return null;
  const fams = new Set(Object.entries(x.completeness || {}).filter(([, c]) => c.tempPct >= 90).map(([m]) => s.models[m]?.family).filter(Boolean));
  const bad = [];
  if (x.errors) bad.push(`${x.errors} Abfrage${x.errors === 1 ? '' : 'n'} fehlgeschlagen`);
  if (x.warmSecAvg > 10) bad.push(`Antwortzeit ${n1(x.warmSecAvg)} s (Ziel ≤ 10 s)`);
  if (x.memPeakMB > 1200) bad.push(`Arbeitsspeicher ${MB(x.memPeakMB)} (Ziel ≤ 1,2 GB)`);
  if (!x.appOk) bad.push('App antwortete während des Tests nicht immer');
  if (fams.size < 3) bad.push(`nur ${fams.size} Modellfamilien mit vollständigen Daten`);
  return { ok: !bad.length, fams: fams.size, bad };
}
function omTestHTML(s) {
  const t = s.omTest; if (!t || s.plan?.mode === 'selfhosted') return ''; // Instanz läuft bereits dauerhaft
  const r = t.result; const canAdmin = !!adminToken() && S.ov.adminEnabled;
  const btn = (label) => (canAdmin ? `<div><button class="btn small" id="om-start" type="button">${label}</button> <span class="msg" id="om-msg"></span></div>` : '<p class="note">Zum Starten das Admin-Token unter „Einstellungen“ hinterlegen.</p>');
  const intro = '<p class="s">Prüft einmalig rund 35 Minuten lang, ob dein Server zusätzlich eine eigene Open-Meteo-Instanz betreiben kann – damit kämen weitere unabhängige Modelle (u. a. NOAA GFS, Météo-France, UK Met Office) kostenlos hinzu. Die Instanz ist auf 1 Prozessorkern und 1,5 GB Arbeitsspeicher begrenzt, die App läuft normal weiter; danach wird alles wieder entfernt. Keine Kosten.</p>';
  let body;
  if (t.pending) body = '<p><span class="tag">startet innerhalb einer Minute</span></p>';
  else if (t.running) body = `<p><span class="tag m">läuft</span> ${esc(r.step || '')} · gestartet ${esc(ago(r.startedAt))}</p><p class="note">Ergebnis nach ca. 35 Minuten – die Seite aktualisiert sich selbst.</p>`;
  else if (!r) body = intro + btn('Test starten');
  else {
    const x = r.summary || {}; const v = omVerdict(r, s);
    const head = r.status === 'ok' && v
      ? (v.ok ? `<p><span class="tag">geeignet</span> ${v.fams} unabhängige Modellfamilien vollständig, Server ausreichend</p>` : `<p><span class="tag warn">mit Einschränkungen</span> ${esc(v.bad.join(' · '))}</p>`)
      : `<p><span class="tag warn">nicht abgeschlossen</span> ${esc(r.error || '')}</p>`;
    const comp = Object.entries(x.completeness || {});
    body = `${head}
      ${r.summary ? `<dl class="kv"><dt>Antwortzeit</dt><dd>erste Abfrage ${n1(x.firstSec)} s · danach Ø ${n1(x.warmSecAvg)} s (max. ${n1(x.warmSecMax)} s)</dd>
        <dt>Arbeitsspeicher</dt><dd>Spitze ${MB(x.memPeakMB)} · frei auf dem Server mind. ${MB(x.memAvailMinMB)}</dd>
        <dt>Prozessor</dt><dd>Ø ${n1(x.cpuAvgPct)} % · Spitze ${n1(x.cpuPeakPct)} % eines Kerns</dd>
        <dt>Speicherplatz</dt><dd>Programm ${MB(x.imageMB)} · Zwischenspeicher ${MB(x.cacheMB)}</dd>
        <dt>Datenverkehr</dt><dd>${MB(x.netRxMB)} im Test${x.netRxPerDayMB !== null ? ` · laufend ca. ${MB(x.netRxPerDayMB)} pro Tag` : ''} (im Server-Tarif enthalten)</dd>
        <dt>App währenddessen</dt><dd>${x.appOk ? `normal (Antwort max. ${n1(x.appSecMax, 2)} s)` : 'zeitweise nicht erreichbar'}</dd></dl>` : ''}
      ${comp.length ? `<details class="more"><summary>Vollständigkeit je Modell (nächste 48 h)</summary><div class="scroll"><table><thead><tr><th>Modell</th><th>Familie</th><th class="n">Temperatur</th><th class="n">Niederschlag</th><th class="n">Variablen</th></tr></thead><tbody>
        ${comp.map(([m, c]) => `<tr><td>${esc(s.models[m]?.label || m)}</td><td class="s">${esc(s.families[s.models[m]?.family] || '')}</td><td class="n">${c.tempPct} %</td><td class="n">${c.precipPct} %</td><td class="n">${c.varsWithData}/${r.config.variables}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      <p class="note">Getestet ${esc(fDmHm(r.startedAt))} · ${r.rounds?.length || 0} von ${r.config?.rounds} Runden · Server ${esc(r.host?.arch || '')}, ${r.host?.cpus || '?'} Kerne. Eine dauerhafte Einbindung erfolgt erst nach deiner Entscheidung.</p>
      ${btn('Erneut testen')}`;
  }
  return `<div class="sec" id="om-test"><div class="sec-head"><h2>Machbarkeitstest: eigene Open-Meteo-Instanz</h2><span class="mute">zusätzliche Wettermodelle</span></div>${body}</div>`;
}
let omPoll = null;
function bindOmTest(el, s) {
  clearTimeout(omPoll);
  const t = s.omTest;
  // Während der Test läuft nur diesen Kasten alle 30 s erneuern (Seite springt nicht)
  if (t && (t.pending || t.running)) {
    omPoll = setTimeout(async () => {
      if (S.view !== 'quellen' || !$('#om-test', el)) return;
      try { const n = await api('/api/sources'); $('#om-test', el).outerHTML = omTestHTML(n); bindOmTest(el, n); } catch { bindOmTest(el, s); }
    }, 30e3);
  }
  $('#om-start', el)?.addEventListener('click', async (ev) => {
    if (!confirm('Machbarkeitstest starten? Er läuft ca. 35 Minuten auf dem Server, die App bleibt währenddessen normal nutzbar.')) return;
    ev.target.disabled = true; const m = $('#om-msg', el);
    try {
      await api('/api/admin/openmeteo-test', { method: 'POST' });
      const n = await api('/api/sources'); $('#om-test', el).outerHTML = omTestHTML(n); bindOmTest(el, n);
    } catch (e) { m.className = 'msg err'; m.textContent = e.message; ev.target.disabled = false; }
  });
}

// Stationen je Einsatzgebiet, Prognosearchiv, Nachrichtenfilter
const PV = { temp: 'Luft', dew: 'Taupunkt', rh: 'Feuchte', precip60: 'Niederschlag', condition: 'Wetter', visibility: 'Sicht', wind: 'Wind' };
const AS = { mosmix: 'DWD MOSMIX', metno: 'MET Norway', app: 'Eigene Bewertung', swsmos: 'SWSMOS' };
const km = (m) => (m === null || m === undefined ? '' : `${n1(m / 1000, m < 10000 ? 1 : 0)} km`);
function stationsHTML(s) {
  const st = s.stations; if (!st) return '';
  const sw = st.swsmos;
  const obsCell = (o, ch) => {
    if (!o) return '<span class="dim">noch keine Messung</span>';
    const parts = o.origin.length > 1
      ? o.origin.map((x) => `<div>${esc(x.values.map((v) => PV[v] || v).join(', '))}: ${esc(x.name)} <span class="dim">${esc(km(x.distanceM))}</span></div>`).join('')
      : `<div>${esc(o.station || '–')} <span class="dim">${esc(km(o.distanceM))}</span></div>`;
    const why = ch?.nearest && o.chosen ? `<div class="dim s">wegen Höhenlage gewählt statt ${esc(ch.nearest.name)} (${esc(km(ch.nearest.distanceM))})</div>` : '';
    const far = o.distanceM > 15000 ? '<div class="dim s">Station über 15 km entfernt – Werte nur eingeschränkt ortsgenau</div>' : '';
    return parts + why + far;
  };
  const swCell = (list) => {
    if (!sw) return '<span class="dim">Prüfung läuft (täglich)</span>';
    if (!list) return '<span class="dim">–</span>';
    if (!list.length) return `<span class="dim">keine Station im Umkreis von ${sw.radiusKm} km</span>`;
    return list.slice(0, 3).map((x) => `<div>${esc(x.name || x.id)} <span class="dim">${esc(km(x.distanceM))}</span>${x.forecastRows > 0 ? ' <span class="tag">Prognose vorhanden</span>' : ''}</div>`).join('');
  };
  const a = s.archive; const nf = s.newsFilter;
  return `<div class="sec"><div class="sec-head"><h2>Stationen je Einsatzgebiet</h2><span class="mute">woher die Werte stammen</span></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Gebiet</th><th>Messung</th><th>Prognosepunkt MOSMIX</th><th>Straßenwetter SWSMOS</th></tr></thead><tbody>
      ${st.locations.map((l) => `<tr><td data-l="Gebiet"><b>${esc(l.name)}</b>${l.elevation != null ? `<div class="dim s">${esc(n1(l.elevation, 0))} m ü. NN</div>` : ''}</td><td data-l="Messung">${obsCell(l.observation, l.choice)}</td><td data-l="MOSMIX">${esc(l.mosmix?.station || '–')}${l.mosmix?.stationId ? ` <span class="dim">${esc(l.mosmix.stationId)}</span>` : ''}</td><td data-l="SWSMOS">${swCell(l.swsmos)}</td></tr>`).join('')}</tbody></table></div>
      <p class="note">Messwerte: Bright Sky füllt fehlende Werte der Hauptstation aus Nachbarstationen auf – dann ist je Messgröße die tatsächliche Station angegeben. SWSMOS: Straßenwetterstationen des DWD mit Prognosen für Fahrbahntemperatur und Fahrbahnzustand${sw ? `; Katalog ${sw.catalogueStations ?? '?'} Stationen, geprüft ${esc(fDmHm(sw.checkedAt))}${sw.probeError ? ` – Prognosedatei: ${esc(sw.probeError)}` : ''}` : ''}. Die Werte fließen noch nicht in die Bewertung ein.</p></div>
    <div class="sec"><div class="grid">
      <div class="c6"><div class="sec-head"><h2>Prognosearchiv</h2><span class="mute">für die spätere Auswertung</span></div>
        <div class="row-list">${a.forecasts.map((f) => `<div class="row-item"><span>${esc(AS[f.source] || f.source)}</span><span class="end dim s">${f.n} Einträge seit ${esc(fDmHm(f.first))}</span></div>`).join('')}
          <div class="row-item"><span>Messwerte (stündlich)</span><span class="end dim s">${a.observations.n ? `${a.observations.n} Stunden seit ${esc(fDmHm(a.observations.first))}` : 'noch keine'}</span></div></div>
        <p class="note">Gespeichert werden je Lauf die Stundenwerte der nächsten 72 h, stündlich die eigene Bewertung (Stufe, Gefahrenfenster, Frostbeginn) und die gemessenen Stundenwerte mit Station – dauerhaft. Datenbank: ${esc(n1(a.db.bytes / 1e6, 1))} MB.</p></div>
      <div class="c6"><div class="sec-head"><h2>Nachrichtenfilter</h2><span class="mute">${nf ? `zuletzt ${esc(ago(nf.at))}` : ''}</span></div>
        <p class="s">Angezeigt werden nur Meldungen mit Bezug zu einem aktiven Einsatzgebiet (Ort, Gemeinde, Landkreis, Region) sowie überregionale Wetterentwicklungen in Niedersachsen/Norddeutschland ohne Schwerpunkt auf einer anderen Region. Autobahnmeldungen nur im Umkreis von 30 km.</p>
        ${nf?.rejected?.length ? `<details class="more"><summary>${nf.rejected.length} winterrelevante Meldung${nf.rejected.length === 1 ? '' : 'en'} zuletzt verworfen</summary><div class="row-list">${nf.rejected.map((r) => `<div class="row-item"><div>${esc(r.title)}<div class="dim s">${esc(r.reason)}</div></div></div>`).join('')}</div></details>` : '<p class="mute s">Zuletzt nichts verworfen.</p>'}</div>
    </div></div>`;
}

// ------------------------------------------------------------------ Ansicht: Einstellungen
export function vSettings() {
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
        <dl class="kv"><dt>Push an die App</dt><dd>${o.channels.pushReady ? `${o.channels.pushDevices || 0} Gerät${o.channels.pushDevices === 1 ? '' : 'e'} angemeldet` : '<b>auf dem Server nicht eingerichtet</b>'}</dd><dt>Dieses Gerät</dt><dd id="p-state">wird geprüft …</dd><dt>Telegram</dt><dd>${o.channels.telegram ? 'eingerichtet' : 'nicht genutzt'}</dd><dt>ntfy</dt><dd>${o.channels.ntfy ? 'eingerichtet' : 'nicht genutzt'}</dd><dt>KI-Auswertung Meldungen</dt><dd>${o.ai ? 'aktiv' : 'aus'}</dd></dl>
        <div class="btns" style="display:flex;gap:8px;margin:10px 0"><button class="btn primary" id="p-on" type="button" hidden>Push auf diesem Gerät aktivieren</button><button class="btn ghost" id="p-off" type="button" hidden>Push hier abmelden</button></div>
        <p class="note" id="p-hint">Warnungen kommen als Mitteilung direkt aufs Gerät, auch wenn die App geschlossen ist. iPhone/iPad (ab iOS 16.4): die Seite zuerst in Safari über „Teilen → Zum Home-Bildschirm“ hinzufügen und die App von dort öffnen. Damit nächtliche Warnungen ankommen, die App in „Nicht stören“ bzw. im Fokus-Modus als Ausnahme zulassen.</p>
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
    <div class="sec"><div class="grid">
      <div class="c7"><div class="sec-head"><h2>Version und Aktualisierung</h2></div><div id="upd">Lade …</div></div>
      <div class="c5"><div class="sec-head"><h2>Datensicherung</h2></div>
        <p class="note">Der Server sichert täglich und vor jeder Aktualisierung. Zusätzlich von Zeit zu Zeit (z. B. monatlich) eine Kopie herunterladen und außerhalb des Servers aufbewahren: Einsatzgebiete, Einstellungen, Verlauf und Rückmeldungen.</p>
        <div><button class="btn" id="b-dl" type="button">Sicherung herunterladen</button> <span class="msg" id="b-msg"></span></div></div>
    </div></div>
  </div>`;
  const msg = (id, text, kind) => { const m = $(id, el); m.textContent = text; m.className = `msg ${kind || ''}`; };
  $('#tok-save', el).onclick = () => { try { localStorage.setItem('wd-admin-token', $('#tok', el).value.trim()); msg('#tok-msg', 'Gespeichert.', 'ok'); } catch { msg('#tok-msg', 'Speichern nicht möglich.', 'err'); } };
  const TS = { sent: 'Testnachricht gesendet – sie sollte in wenigen Sekunden erscheinen.', no_channel: 'Kein Empfänger: zuerst Push auf einem Gerät aktivieren.', failed: 'Versand fehlgeschlagen – Details unter Verlauf.' };
  $('#t-send', el).onclick = async () => { try { const r = await api('/api/admin/test-notification', { method: 'POST' }); msg('#t-msg', TS[r.status] || `Status: ${r.status}`, r.status === 'sent' ? 'ok' : 'err'); } catch (e) { msg('#t-msg', e.message, 'err'); } };
  setupPush(el, o, msg);
  renderUpdate(el);
  $('#b-dl', el).onclick = async () => {
    try { const b = await api('/api/admin/backup'); const u = URL.createObjectURL(b); const x = document.createElement('a'); x.href = u; x.download = `winterdienst-${new Date().toISOString().slice(0, 10)}.db`; x.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); msg('#b-msg', 'Sicherung heruntergeladen.', 'ok'); } catch (e) { msg('#b-msg', e.message, 'err'); }
  };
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

// ------------------------------------------------------------------ Push auf diesem Gerät
const deviceLabel = () => { const u = navigator.userAgent; return /iPhone/.test(u) ? 'iPhone' : /iPad|Macintosh.*Mobile/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows-PC' : 'Gerät'; };
const b64ToBytes = (s) => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function setupPush(el, o, msg) {
  const st = $('#p-state', el); const on = $('#p-on', el); const off = $('#p-off', el);
  const show = (text, { canOn = false, canOff = false } = {}) => { st.textContent = text; on.hidden = !canOn; off.hidden = !canOff; };
  const ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (!o.channels.pushReady) return show('nicht möglich – Server ohne Push-Schlüssel');
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return show(ios && !standalone ? 'erst als Home-Bildschirm-App möglich (Safari → Teilen → Zum Home-Bildschirm)' : 'dieser Browser unterstützt keine Push-Mitteilungen');
  }
  if (Notification.permission === 'denied') return show('Mitteilungen sind blockiert – in den Geräte- bzw. Browser-Einstellungen erlauben');
  const reg = await navigator.serviceWorker.ready;
  const refresh = async () => {
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return show('nicht angemeldet', { canOn: true });
    try {
      const r = await api('/api/admin/push/status', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) });
      return r.registered ? show('angemeldet – erhält Warnungen', { canOff: true }) : show('nicht beim Server angemeldet', { canOn: true });
    } catch { return show('Status unbekannt (Admin-Token eingetragen?)', { canOn: true }); }
  };
  on.onclick = async () => {
    try {
      if (!localStorage.getItem('wd-admin-token')) throw new Error('Zuerst oben das Admin-Token eintragen und speichern.');
      if (await Notification.requestPermission() !== 'granted') throw new Error('Mitteilungen wurden nicht erlaubt.');
      const { publicKey } = await api('/api/push/key');
      if (!publicKey) throw new Error('Push ist auf dem Server nicht eingerichtet.');
      let sub = await reg.pushManager.getSubscription();
      const key = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
      if (sub && key && key.join() !== b64ToBytes(publicKey).join()) { await sub.unsubscribe(); sub = null; } // Serverschlüssel gewechselt
      sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
      await api('/api/admin/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON(), label: deviceLabel() }) });
      msg('#t-msg', 'Push aktiviert. Jetzt „Testnachricht senden“ drücken.', 'ok');
    } catch (e) { msg('#t-msg', e.message, 'err'); }
    refresh();
  };
  off.onclick = async () => {
    try {
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await api('/api/admin/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {}); await sub.unsubscribe(); }
      msg('#t-msg', 'Dieses Gerät erhält keine Push-Mitteilungen mehr.', 'ok');
    } catch (e) { msg('#t-msg', e.message, 'err'); }
    refresh();
  };
  refresh();
}

// ------------------------------------------------------------------ Version und Aktualisierung
// Anzeige dessen, was der Update-Agent auf dem Server ermittelt; Installation nur nach Freigabe (Admin-Token).
const RES = { ok: ['', 'erfolgreich'], running: ['m', 'läuft'], failed: ['warn', 'fehlgeschlagen'], rolled_back: ['warn', 'zurückgesetzt'] };
let updTimer = null;
async function renderUpdate(el) {
  clearTimeout(updTimer);
  const box = $('#upd', el); if (!box) return;
  let u;
  try { u = await api('/api/version'); } catch (e) { box.innerHTML = `<p class="mute">${esc(e.message)}</p>`; return; }
  if (S.view !== 'einstellungen' || !document.body.contains(box)) return;
  const short = (sha) => (sha && sha !== 'unknown' ? sha.slice(0, 7) : 'unbekannt');
  const inst = u.installed;
  const la = u.lastAttempt; const busy = u.running || u.pending;
  const list = u.available?.commits || [];
  box.innerHTML = `<dl class="kv">
      <dt>Installiert</dt><dd>${esc(short(inst.commit))}${inst.date ? ` · ${esc(fDmHm(inst.date))}` : ''}${inst.subject ? `<div class="dim s">${esc(inst.subject)}</div>` : ''}</dd>
      <dt>Letztes Update</dt><dd>${u.lastSuccess ? esc(fDmHm(u.lastSuccess.at)) : '–'}</dd>
      ${la && la.result !== 'ok' || busy ? `<dt>Status</dt><dd>${busy ? `<span class="tag m">läuft</span> ${esc(u.pending ? 'Freigegeben – startet innerhalb einer Minute …' : la?.message || '')}` : `<span class="tag ${RES[la.result]?.[0] || ''}">${esc(RES[la.result]?.[1] || la.result)}</span> ${esc(la.message || '')} <span class="dim s">${esc(fDmHm(la.at))}</span>`}</dd>` : ''}
    </dl>
    ${!u.agent ? '<p class="note">Die automatische Aktualisierung ist auf dem Server noch nicht eingerichtet (einmaliger Schritt).</p>'
      : `${list.length ? `<h3 class="sub-h">${list.length === 1 ? '1 neue Version' : `${list.length} neue Versionen`} verfügbar</h3>
        <div class="row-list">${list.slice(0, 8).map((c) => `<div class="row-item"><div>${esc(c.subject)}<div class="dim s">${esc(fDmHm(c.date))} · ${esc(short(c.sha))}</div></div></div>`).join('')}</div>
        ${list.length > 8 ? `<p class="dim s">… und ${list.length - 8} weitere</p>` : ''}`
        : `<p class="mute s">Keine neue Version${u.available ? ` · geprüft ${esc(ago(u.available.checkedAt))}` : ''}${u.available?.error ? ` · ${esc(u.available.error)}` : ''}</p>`}
      <div class="btns" style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0">${list.length ? `<button class="btn primary" id="u-go" type="button"${busy ? ' disabled' : ''}>Update installieren</button>` : ''}<button class="btn ghost" id="u-chk" type="button"${busy ? ' disabled' : ''}>Jetzt prüfen</button></div>
      <span class="msg" id="u-msg"></span>
      <p class="note">Ablauf: Sicherung der Datenbank → neue Version bauen → Funktionsprüfung → bei Problemen automatisch zurück zur bisherigen Version. Dauer meist 3–6 Minuten; die App ist dabei nur kurz nicht erreichbar.</p>`}`;
  const m = (t, k) => { const x = $('#u-msg', box); if (x) { x.textContent = t; x.className = `msg ${k || ''}`; } };
  const go = $('#u-go', box);
  if (go) go.onclick = async () => {
    if (!confirm(`Update installieren?\n\n${list[0].subject}${list.length > 1 ? `\n(+ ${list.length - 1} weitere Änderungen)` : ''}`)) return;
    try { await api('/api/admin/update', { method: 'POST', body: JSON.stringify({ sha: u.available.head || list[0].sha }) }); m('Freigegeben.', 'ok'); renderUpdate(el); } catch (e) { m(e.message, 'err'); }
  };
  const chk = $('#u-chk', box);
  if (chk) chk.onclick = async () => {
    try { await api('/api/admin/update/check', { method: 'POST' }); m('Wird geprüft …', 'ok'); updTimer = setTimeout(() => renderUpdate(el), 70e3); } catch (e) { m(e.message, 'err'); }
  };
  // Während eines Updates regelmäßig nachsehen; ist eine neue Version aktiv, die Seite neu laden (neue App-Dateien)
  if (busy) {
    updTimer = setTimeout(async () => {
      try { const v = await api('/api/version'); if (v.installed.commit !== inst.commit && !v.running) { location.reload(); return; } } catch { /* Neustart läuft */ }
      renderUpdate(el);
    }, 10e3);
  }
}
