// Grafischer Modellvergleich: Übereinstimmung je Gefahr, Spannweite des Beginns, Temperaturverlauf je Modellfamilie.
import { esc, n1, fHm, fWdHm, fWd, fHour, HZ, FAM, glyph, tip } from './util.js';

const H = 3600e3;
const ABBR = { dwd: 'IC', ecmwf: 'EC', noaa: 'GF', meteofrance: 'MF', ukmo: 'UK', mosmix: 'MO' };
const ORDER = ['freezing_rain', 'snow', 'freezing_wet', 'refreeze', 'hoarfrost', 'ground_frost', 'temp_drop', 'zero_crossing'];
const famName = (f, basis) => basis?.families?.find((x) => x.family === f)?.label || FAM[f] || f;

// Datenbasis: wie viele unabhängige Modellfamilien stehen hinter der Bewertung?
export function basisLine(a) {
  const b = a.basis; if (!b) return '';
  const max = Math.max(5, b.expected ? b.expected.filter((f) => f !== 'mosmix').length : 5);
  return `<div class="basis"><span class="meter" aria-hidden="true">${Array.from({ length: max }, (_, i) => `<i class="${i < b.independent ? 'on' : ''}"></i>`).join('')}</span>
    <span><b style="color:var(--ink)">${b.independent} unabhängige Modellfamilie${b.independent === 1 ? '' : 'n'}</b> · Datenbasis ${esc(b.rating)}${b.missing?.length ? ` · fehlend: ${esc(b.missing.map((f) => FAM[f] || f).join(', '))}` : ''}</span></div>`;
}

// Übereinstimmung je erkannter Gefahr: Punkte je Familie, Spannweite des Beginns über die Einzelmodelle
export function agreement(a, { compact = false } = {}) {
  const hz = (a.hazards || []).filter((h) => h.level !== 'green').sort((x, y) => ORDER.indexOf(x.hazard) - ORDER.indexOf(y.hazard));
  if (!hz.length) return `<p class="mute">Kein Modell zeigt in den nächsten Tagen eine winterdienstrelevante Gefahr.</p>${basisLine(a)}`;
  const fams = (a.basis?.families || []);
  const t0 = Date.now(); const span = 72 * H;
  const rows = hz.slice(0, compact ? 3 : 8).map((h) => {
    const det = new Set(h.agreement.families);
    const starts = (a.models || []).flatMap((m) => m.hazards.filter((x) => x.hazard === h.hazard).map((x) => Date.parse(x.start))).filter((ms) => ms >= t0 - 6 * H && ms <= t0 + span);
    const s1 = starts.length ? Math.min(...starts) : null; const s2 = starts.length ? Math.max(...starts) : null;
    const pos = (ms) => Math.max(0, Math.min(100, ((ms - t0) / span) * 100));
    const dots = fams.map((f) => `<span class="dot ${det.has(f.label) ? 'on' : ''} ${f.dependent ? 'dep' : ''}" title="${esc(f.label)}${f.dependent ? ' (abhängig)' : ''}: ${det.has(f.label) ? 'erkennt die Gefahr' : 'kein Signal'}">${esc(ABBR[f.family] || f.family.slice(0, 2).toUpperCase())}</span>`).join('');
    return `<div class="agree-row">
      <div><div class="nm">${glyph(h.level)}${esc(HZ[h.hazard] || h.label)}</div><div class="meta">Sicherheit ${esc(h.confidence)}</div></div>
      <div><div class="dots">${dots}<span class="mute s" style="margin-left:6px">${h.agreement.detect} von ${h.agreement.available}</span></div>
        ${s1 !== null ? `<div class="span-bar" title="Beginn je Modell zwischen ${fWdHm(new Date(s1).toISOString())} und ${fWdHm(new Date(s2).toISOString())}"><i style="left:${pos(s1)}%;width:${Math.max(1.2, pos(s2) - pos(s1))}%"></i><b style="left:${pos(Date.parse(h.start))}%"></b></div>
        <div class="meta">Beginn ${s1 === s2 ? fWdHm(new Date(s1).toISOString()) : `${fWdHm(new Date(s1).toISOString())} bis ${fWdHm(new Date(s2).toISOString())}`} · Median ${fWdHm(h.start)}${h.snow ? ` · Schnee 24 h ${n1(h.snow.min24)}–${n1(h.snow.max24)} cm` : ''}</div>` : ''}
      </div></div>`;
  });
  return `<div class="agree">${rows.join('')}</div>
    ${compact ? '' : '<p class="note">Punkte: je Modellfamilie (gestrichelt = abhängige Quelle, z. B. MOSMIX). Balken: Spannweite des Beginns über alle Einzelmodelle in den nächsten 72 h, Strich = Median.</p>'}
    <div style="margin-top:14px">${basisLine(a)}</div>`;
}

// Temperaturverlauf je Familie (eine Achse), Median hervorgehoben; Hover hebt eine Familie hervor
export function drawFamilies(host, a) {
  const rows = (a.hourly || []).slice(0, 48);
  const fams = [...new Set(rows.flatMap((r) => Object.keys(r.perFamily || {})))];
  if (!fams.length) { host.innerHTML = '<p class="mute">Keine Modelldaten.</p>'; return; }
  const draw = () => {
    const W = Math.max(300, host.clientWidth); const Hh = 210; const L = 36; const R = W < 560 ? 8 : 96; const T = 12; const B = 24;
    const vals = rows.flatMap((r) => Object.values(r.perFamily || {})).filter((v) => v !== null);
    const lo = Math.floor(Math.min(-1, ...vals) - 0.5); const hi = Math.ceil(Math.max(2, ...vals) + 0.5);
    const n = rows.length; const cw = (W - L - R) / n;
    const x = (i) => L + (i + 0.5) * cw; const y = (v) => T + ((hi - v) / (hi - lo)) * (Hh - T - B);
    const out = [`<svg class="chart" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="Temperatur je Modellfamilie, 48 Stunden">`];
    const st = hi - lo > 10 ? 2 : 1;
    for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) out.push(`<line class="${v === 0 ? 'zero' : 'grid'}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}°</text>`);
    rows.forEach((r, i) => { const ms = Date.parse(r.time); const hh = fHour(ms); if (hh === '00') out.push(`<line class="grid" x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${Hh - B}"/><text class="lab" x="${x(i) + 4}" y="${Hh - 6}">${fWd(ms)}</text>`); else if (Number(hh) % 6 === 0) out.push(`<text x="${x(i)}" y="${Hh - 6}" text-anchor="middle">${hh}</text>`); });
    const ends = [];
    for (const f of fams) {
      let d = ''; let pen = false; let last = null;
      rows.forEach((r, i) => { const v = r.perFamily?.[f]; if (v === null || v === undefined) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; last = { i, v }; });
      out.push(`<path class="fam" data-f="${esc(f)}" d="${d}"/>`);
      if (last) ends.push({ f, y: y(last.v), x: x(last.i) });
    }
    let dm = ''; let pen = false;
    rows.forEach((r, i) => { if (r.temp === null) { pen = false; return; } dm += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.temp).toFixed(1)}`; pen = true; });
    out.push(`<path class="tline" d="${dm}"/>`);
    if (R > 40) { // Direktbeschriftung mit Kollisionsausgleich
      // Eng beieinanderliegende Linienenden werden zu einer Sammelbeschriftung zusammengefasst
      ends.sort((p, q) => p.y - q.y);
      const groups = [];
      for (const e of ends) { const g = groups[groups.length - 1]; if (g && e.y - g.at(-1).y < 14) g.push(e); else groups.push([e]); }
      const labs = groups.map((g) => ({ fs: g.map((e) => e.f), y: g.reduce((s, e) => s + e.y, 0) / g.length }));
      for (let k = 1; k < labs.length; k++) if (labs[k].y - labs[k - 1].y < 15) labs[k].y = labs[k - 1].y + 15;
      const over = labs.length ? labs.at(-1).y - (Hh - B - 4) : 0; // nicht unter die Zeitachse rutschen
      if (over > 0) labs.forEach((l) => { l.y = Math.max(T + 4, l.y - over); });
      for (const l of labs) {
        const names = l.fs.map((f) => FAM[f] || f);
        const txt = l.fs.length === 1 ? names[0] : `${l.fs.length} Familien`;
        out.push(`<text x="${W - R + 6}" y="${l.y + 4}" data-f="${esc(l.fs.join('|'))}"><title>${esc(names.join(', '))}</title>${esc(txt)}</text>`);
      }
    }
    out.push(`<rect class="hit" x="${L}" y="0" width="${W - L - R}" height="${Hh - B}" fill="transparent"/></svg>`);
    host.innerHTML = out.join('');
    const svg = host.querySelector('svg');
    const hl = (f) => { const set = new Set((f || '').split('|')); svg.querySelectorAll('.fam').forEach((p) => p.classList.toggle('hi', set.has(p.dataset.f))); };
    svg.querySelectorAll('text[data-f]').forEach((t) => { t.addEventListener('pointerenter', () => hl(t.dataset.f)); t.addEventListener('pointerleave', () => hl(null)); });
    svg.querySelector('.hit').addEventListener('pointermove', (ev) => {
      const bb = svg.getBoundingClientRect(); const px = (ev.clientX - bb.left) * (W / bb.width);
      const i = Math.max(0, Math.min(n - 1, Math.floor((px - L) / cw))); const r = rows[i];
      const list = Object.entries(r.perFamily || {}).sort((p, q) => q[1] - p[1]);
      tip.show(`<b>${fWdHm(r.time)}</b>${list.map(([f, v]) => `<div class="row"><span>${esc(FAM[f] || f)}</span><span>${n1(v)} °C</span></div>`).join('')}<div class="row" style="margin-top:4px"><span>Median</span><span>${n1(r.temp)} °C</span></div>`, ev.clientX, ev.clientY);
    });
    svg.querySelector('.hit').addEventListener('pointerleave', () => tip.hide());
  };
  draw();
  if (host._ro) host._ro.disconnect();
  let lw = host.clientWidth; host._ro = new ResizeObserver(() => { if (Math.abs(host.clientWidth - lw) > 4) { lw = host.clientWidth; draw(); } }); host._ro.observe(host);
}

// Ausführliche Tabelle (aufklappbar)
export function modelTable(a) {
  const models = a.models || [];
  const cols = ORDER.filter((h) => models.some((m) => m.hazards.some((x) => x.hazard === h)));
  const sh = (iso) => `${fWd(Date.parse(iso))} ${fHm(iso)}`;
  return `<div class="scroll"><table class="stack"><thead><tr><th>Modell</th><th class="n">Min °C</th><th class="n">Max °C</th><th class="n">Niederschl. mm</th><th class="n">Schnee cm</th>${cols.map((h) => `<th>${esc(HZ[h])}</th>`).join('')}<th>Daten bis</th></tr></thead><tbody>
    ${models.map((m) => `<tr><td data-l="Modell"><b>${esc(m.label)}</b> <span class="dim">${esc(m.provider)}</span><br><span class="dim s">${esc(famName(m.family, a.basis))} · ${esc(m.res || '')}</span>${m.note ? `<br><span class="dim s">${esc(m.note)}</span>` : ''}</td>
      <td class="n" data-l="Min °C">${n1(m.minT)}</td><td class="n" data-l="Max °C">${n1(m.maxT)}</td><td class="n" data-l="Niederschlag">${n1(m.precip)}</td><td class="n" data-l="Schnee cm">${m.snow === null ? '<span class="dim" title="nur abgeleitet">–</span>' : n1(m.snow)}</td>
      ${cols.map((h) => { const x = m.hazards.find((y) => y.hazard === h); return `<td data-l="${esc(HZ[h])}">${x ? `ab ${esc(sh(x.start))}` : '<span class="dim">–</span>'}</td>`; }).join('')}
      <td class="s" data-l="Daten bis">${m.validUntil ? fWdHm(m.validUntil) : '–'}</td></tr>`).join('')}
  </tbody></table></div><p class="note">Zellen: frühester Beginn der Gefahr im jeweiligen Modell (48 h). Modelle derselben Familie (z. B. ICON-D2 und ICON-EU) und abhängige Quellen (MOSMIX, MET Norway außerhalb Skandinaviens) gelten nicht als unabhängige Bestätigung.</p>`;
}
