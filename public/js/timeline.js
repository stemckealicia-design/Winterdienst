// Zeitleiste 24–48 h: Temperatur (Luft, Spanne, Boden), Frostgrenze, Niederschlag, Gefahrenfenster,
// Nacht/Sonnenauf- und -untergang. Gemeinsame Zeitachse, je Größe eine eigene Achse (keine Doppelachsen).
import { esc, n1, fHour, fHm, fWd, fWdHm, LI, LEVELS, HZ, FAM, tip } from './util.js';

const H = 3600e3;
const LVLC = { green: 'var(--lv-green)', yellow: 'var(--lv-yellow)', orange: 'var(--lv-orange)', red: 'var(--lv-red)' };

function hourLevels(a, rows) {
  const byHz = {};
  for (const h of a.hazards || []) if (!byHz[h.hazard] || LI(h.level) > LI(byHz[h.hazard])) byHz[h.hazard] = h.level;
  return rows.map((r) => {
    const t = Date.parse(r.time);
    let lv = null;
    for (const hz of r.hazards) { const l = byHz[hz] || 'yellow'; if (l !== 'green' && (!lv || LI(l) > LI(lv))) lv = l; }
    for (const w of a.official || []) if (Date.parse(w.onset) <= t && (!w.expires || Date.parse(w.expires) > t) && w.winter !== false && LI(w.level) >= 1 && (!lv || LI(w.level) > LI(lv))) lv = w.level;
    return lv;
  });
}

export function drawTimeline(host, a, { hours = 48 } = {}) {
  const rows = (a.hourly || []).slice(0, hours);
  if (!rows.length || !rows.some((r) => r.temp !== null)) {
    host.innerHTML = '<div class="alert page-alert"><svg viewBox="0 0 24 24"><path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18v.5"/></svg><div><b>Keine Prognosedaten für die nächsten Stunden</b>Die Zeitleiste kann nicht gezeichnet werden. Das ist keine Entwarnung.</div></div>';
    return;
  }
  const draw = () => render(host, a, rows);
  draw();
  if (host._ro) host._ro.disconnect();
  let lastW = host.clientWidth;
  host._ro = new ResizeObserver(() => { if (Math.abs(host.clientWidth - lastW) > 4) { lastW = host.clientWidth; draw(); } });
  host._ro.observe(host);
}

function render(host, a, rows) {
  const W = Math.max(300, host.clientWidth);
  const narrow = W < 560;
  const L = narrow ? 30 : 40; const R = narrow ? 8 : 52;
  const top = 34;                      // Kopf: Tage, Sonne
  const hT = narrow ? 128 : 168;       // Temperatur
  const hasFzl = rows.some((r) => r.fzl !== null && r.fzl !== undefined);
  const hF = hasFzl ? 46 : 0;          // Frostgrenze
  const hP = narrow ? 56 : 70;         // Niederschlag
  const hZ = 26;                       // Gefahrenleiste
  const gap = 18;
  const yT0 = top; const yF0 = yT0 + hT + (hasFzl ? gap : 0); const yP0 = yF0 + hF + gap; const yZ0 = yP0 + hP + gap;
  const Ht = yZ0 + hZ + 24;
  const n = rows.length; const cw = (W - L - R) / n;
  const t0 = Date.parse(rows[0].time);
  const xt = (ms) => L + ((ms - t0) / H) * cw;
  const xi = (i) => L + (i + 0.5) * cw;
  const out = [];
  out.push(`<svg class="chart" viewBox="0 0 ${W} ${Ht}" width="${W}" height="${Ht}" role="img" aria-label="Zeitleiste der nächsten ${n} Stunden: Temperatur, Frostgrenze, Niederschlag und Gefahrenfenster">`);

  // --- Nacht (Sonnenuntergang bis -aufgang) über alle Ebenen ---
  const sun = a.sun || [];
  const tEnd = t0 + n * H;
  for (let i = 0; i < sun.length; i++) {
    const set = Date.parse(sun[i].sunset); const rise = sun[i + 1] ? Date.parse(sun[i + 1].sunrise) : null;
    const s = Math.max(set, t0); const e = Math.min(rise ?? tEnd, tEnd);
    if (e > s) out.push(`<rect class="night" x="${xt(s)}" y="${top - 6}" width="${xt(e) - xt(s)}" height="${Ht - top - 18}"/>`);
  }
  const firstRise = sun.length ? Date.parse(sun[0].sunrise) : null;
  if (firstRise && firstRise > t0) { // Nacht vor dem ersten Sonnenaufgang (falls Zeitleiste nachts beginnt)
    const prevSet = sun.find((s) => Date.parse(s.sunset) < t0);
    if (!prevSet) out.push(`<rect class="night" x="${L}" y="${top - 6}" width="${xt(Math.min(firstRise, tEnd)) - L}" height="${Ht - top - 18}"/>`);
  }

  // --- Kritische Zeitfenster (≥ Orange): Hinterlegung über alle Ebenen + Beschriftung ---
  const wins = (a.windows || []).map((w) => ({ ...w, s: Math.max(Date.parse(w.start), t0), e: Math.min(Date.parse(w.end || w.start) + (w.end ? 0 : H), tEnd) })).filter((w) => w.e > w.s);
  const merged = [];
  for (const w of wins.sort((p, q) => p.s - q.s)) {
    const m = merged.find((x) => w.s <= x.e && w.e >= x.s);
    if (m) { m.s = Math.min(m.s, w.s); m.e = Math.max(m.e, w.e); if (LI(w.level) > LI(m.level)) m.level = w.level; m.labels.add(HZ[w.hazard] || w.label); } else merged.push({ ...w, labels: new Set([HZ[w.hazard] || w.label]) });
  }
  for (const m of merged) {
    const x1 = xt(m.s); const x2 = xt(m.e);
    out.push(`<rect x="${x1}" y="${top - 6}" width="${x2 - x1}" height="${Ht - top - 18}" fill="${LVLC[m.level]}" opacity=".09"/>`);
    out.push(`<line x1="${x1}" x2="${x1}" y1="${top - 6}" y2="${Ht - 24}" stroke="${LVLC[m.level]}" stroke-width="1.2" opacity=".7"/>`);
  }

  // --- Kopf: Tageswechsel, Sonnenauf-/-untergang ---
  rows.forEach((r, i) => {
    const ms = Date.parse(r.time);
    if (fHour(ms) === '00') {
      out.push(`<line class="grid" x1="${xt(ms)}" x2="${xt(ms)}" y1="6" y2="${Ht - 20}"/>`);
      if (xt(ms) > L + 40) out.push(`<text class="lab" x="${xt(ms) + 6}" y="14">${fWd(ms)}</text>`);
    }
  });
  out.push(`<text class="lab" x="${L}" y="14">jetzt</text>`);
  for (const s of sun) for (const [k, v] of [['rise', s.sunrise], ['set', s.sunset]]) {
    const ms = Date.parse(v); if (ms < t0 || ms > tEnd) continue;
    const x = xt(ms); if (x < L + 44) continue;
    out.push(`<g transform="translate(${x},${top - 16})"><path d="M-6 3a6 6 0 0 1 12 0z" class="sun"/>${k === 'rise' ? '<path d="M0 -6v-4m-2 2 2-2 2 2" stroke="var(--ink-3)" stroke-width="1.2" fill="none"/>' : '<path d="M0 -10v4m-2-2 2 2 2-2" stroke="var(--ink-3)" stroke-width="1.2" fill="none"/>'}</g>`);
    if (!narrow) out.push(`<text x="${x + 9}" y="${top - 12}">${fHm(v)}</text>`);
  }

  // --- Temperatur ---
  const temps = rows.flatMap((r) => [r.tempMin, r.tempMax, r.ground, r.temp]).filter((v) => v !== null && v !== undefined);
  const lo = Math.floor(Math.min(-2, ...temps) - 0.5); const hi = Math.ceil(Math.max(3, ...temps) + 0.5);
  const yT = (v) => yT0 + 6 + ((hi - v) / (hi - lo)) * (hT - 12);
  const step = hi - lo > 16 ? 4 : hi - lo > 8 ? 2 : 1;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    if (v !== 0) out.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${yT(v)}" y2="${yT(v)}"/>`);
    out.push(`<text x="${L - 7}" y="${yT(v) + 4}" text-anchor="end">${v}°</text>`);
  }
  out.push(`<line class="zero" x1="${L}" x2="${W - R}" y1="${yT(0)}" y2="${yT(0)}"/>`);
  const line = (key) => {
    let d = ''; let pen = false;
    rows.forEach((r, i) => { const v = r[key]; if (v === null || v === undefined) { pen = false; return; } d += `${pen ? 'L' : 'M'}${xi(i).toFixed(1)},${yT(v).toFixed(1)}`; pen = true; });
    return d;
  };
  const up = rows.map((r, i) => (r.tempMax === null ? null : `${xi(i).toFixed(1)},${yT(r.tempMax).toFixed(1)}`)).filter(Boolean);
  const dn = rows.map((r, i) => (r.tempMin === null ? null : `${xi(i).toFixed(1)},${yT(r.tempMin).toFixed(1)}`)).filter(Boolean).reverse();
  if (up.length > 1) out.push(`<path class="band" d="M${up.join('L')}L${dn.join('L')}Z"/>`);
  out.push(`<path class="gline" d="${line('ground')}"/><path class="tline" d="${line('temp')}"/>`);
  // Direkte Beschriftung am Ende (statt Legende)
  const lastIdx = (k) => { for (let i = n - 1; i >= 0; i--) if (rows[i][k] !== null && rows[i][k] !== undefined) return i; return -1; };
  if (!narrow) {
    const li = lastIdx('temp'); const lg = lastIdx('ground');
    let yl = li >= 0 ? yT(rows[li].temp) : null; let yg = lg >= 0 ? yT(rows[lg].ground) : null;
    if (yl !== null && yg !== null && Math.abs(yl - yg) < 13) { if (yl < yg) { yl -= 6; yg += 6; } else { yl += 6; yg -= 6; } }
    if (yl !== null) out.push(`<text class="lab" x="${W - R + 6}" y="${yl + 4}" style="fill:var(--ice)">Luft</text>`);
    if (yg !== null) out.push(`<text class="lab" x="${W - R + 6}" y="${yg + 4}" style="fill:var(--ground)">Boden</text>`);
  }

  // --- Frostgrenze ---
  if (hasFzl) {
    const fz = rows.map((r) => r.fzl).filter((v) => v !== null && v !== undefined);
    const fMax = Math.max(500, Math.ceil(Math.max(...fz) / 500) * 500);
    const yF = (v) => yF0 + hF - (Math.max(0, v) / fMax) * hF;
    let d = ''; let area = ''; let pen = false; let first = null; let lastX = null;
    rows.forEach((r, i) => { if (r.fzl === null || r.fzl === undefined) { pen = false; return; } const p = `${xi(i).toFixed(1)},${yF(r.fzl).toFixed(1)}`; d += `${pen ? 'L' : 'M'}${p}`; if (first === null) first = xi(i); lastX = xi(i); area += `${area ? 'L' : 'M'}${p}`; pen = true; });
    if (area) out.push(`<path class="farea" d="${area}L${lastX},${yF0 + hF}L${first},${yF0 + hF}Z"/>`);
    out.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${yF0 + hF}" y2="${yF0 + hF}"/><path class="fline" d="${d}"/>`);
    out.push(`<text x="${L - 7}" y="${yF0 + 8}" text-anchor="end">${n1(fMax / 1000)} km</text><text x="${L - 7}" y="${yF0 + hF + 3}" text-anchor="end">0</text>`);
    out.push(`<text class="lab" x="${L + 4}" y="${yF0 - 4}">Frostgrenze</text>`);
  }

  // --- Niederschlag (mm/h Wasser; Farbe = Phase) ---
  const pMax = Math.max(1, ...rows.map((r) => r.precip || 0));
  const yP = (v) => yP0 + hP - (v / pMax) * hP;
  out.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${yP0 + hP}" y2="${yP0 + hP}"/>`);
  out.push(`<text x="${L - 7}" y="${yP0 + 8}" text-anchor="end">${n1(pMax)}</text><text x="${L - 7}" y="${yP0 + hP + 3}" text-anchor="end">0</text>`);
  out.push(`<text class="lab" x="${L + 4}" y="${yP0 - 4}">Niederschlag mm/h</text>`);
  const bw = Math.max(1.5, cw - (cw > 8 ? 2 : 1));
  rows.forEach((r, i) => {
    const p = r.precip || 0; if (p < 0.02) return;
    const isSnow = (r.snow || 0) >= 0.05;
    const y = yP(p);
    out.push(`<rect class="${isSnow ? 'snowb' : 'rain'}" x="${(xi(i) - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, yP0 + hP - y).toFixed(1)}" rx="${Math.min(3, bw / 3)}"/>`);
  });

  // --- Gefahrenleiste: abgeleitete Stufe je Stunde + Fensterbeschriftung ---
  out.push(`<text class="lab" x="${L + 4}" y="${yZ0 - 4}">Glätte- und Schneegefahr</text>`);
  const lv = hourLevels(a, rows);
  lv.forEach((l, i) => {
    if (!l) { out.push(`<rect x="${(xi(i) - bw / 2).toFixed(1)}" y="${yZ0 + 9}" width="${bw.toFixed(1)}" height="4" rx="2" fill="var(--line-2)"/>`); return; }
    out.push(`<rect x="${(xi(i) - bw / 2).toFixed(1)}" y="${yZ0 + (l === 'yellow' ? 6 : 2)}" width="${bw.toFixed(1)}" height="${l === 'yellow' ? 10 : 18}" rx="2" fill="${LVLC[l]}"/>`);
  });
  for (const m of merged) {
    const x1 = xt(m.s); const x2 = xt(m.e); const label = [...m.labels].join(' · ');
    const room = x2 - x1;
    const text = `${label} ${fHm(new Date(m.s).toISOString())}–${fHm(new Date(m.e).toISOString())}`;
    if (room > text.length * 6.3) out.push(`<text class="lab" x="${x1 + 4}" y="${yT0 + 2}" style="fill:var(--ink)">${esc(text)}</text>`);
    else out.push(`<text class="lab" x="${x1 + 4}" y="${yT0 + 2}" style="fill:var(--ink)">${esc(fHm(new Date(m.s).toISOString()))}</text>`);
  }

  // --- Stundenachse + „jetzt“ ---
  rows.forEach((r, i) => {
    const ms = Date.parse(r.time); const hh = fHour(ms);
    if (Number(hh) % (narrow ? 6 : 3) === 0) out.push(`<text x="${xt(ms)}" y="${Ht - 6}" text-anchor="middle">${hh}</text>`);
  });
  const nowX = xt(Date.now());
  if (nowX >= L && nowX <= W - R) out.push(`<line class="now" x1="${nowX}" x2="${nowX}" y1="${top - 6}" y2="${Ht - 20}"/>`);
  out.push(`<line class="xh" id="tl-xh" x1="0" x2="0" y1="${top - 6}" y2="${Ht - 20}" visibility="hidden"/>`);
  out.push(`<rect class="hit" x="${L}" y="0" width="${W - L - R}" height="${Ht - 16}" fill="transparent"/>`);
  out.push('</svg>');
  host.innerHTML = out.join('');

  // --- Fadenkreuz + Tooltip ---
  const svg = host.querySelector('svg'); const xh = svg.querySelector('#tl-xh'); const hit = svg.querySelector('.hit');
  const move = (ev) => {
    const bb = svg.getBoundingClientRect();
    const px = (ev.clientX - bb.left) * (W / bb.width);
    const i = Math.max(0, Math.min(n - 1, Math.floor((px - L) / cw)));
    const r = rows[i];
    xh.setAttribute('x1', xi(i)); xh.setAttribute('x2', xi(i)); xh.setAttribute('visibility', 'visible');
    const row = (k, v) => `<div class="row"><span>${k}</span><span>${v}</span></div>`;
    const fam = Object.entries(r.perFamily || {}).map(([f, v]) => row(esc(FAM[f] || f), `${n1(v)} °C`)).join('');
    tip.show(`<b>${fWdHm(r.time)}</b>${row('Luft (Median)', `${n1(r.temp)} °C`)}${r.tempMin !== r.tempMax ? row('Modellspanne', `${n1(r.tempMin)} … ${n1(r.tempMax)} °C`) : ''}${row('Boden/Oberfläche', `${n1(r.ground)} °C`)}${row('Taupunkt', `${n1(r.dew)} °C`)}${row('Niederschlag', `${n1(r.precip, 2)} mm`)}${(r.snow || 0) > 0 ? row('davon Schnee', `${n1(r.snow)} cm`) : ''}${r.fzl !== null && r.fzl !== undefined ? row('Frostgrenze', `${n1(r.fzl, 0)} m`) : ''}${r.hazards.length ? `<div style="margin-top:6px"><b style="display:inline">${r.hazards.map((h) => esc(HZ[h] || h)).join(', ')}</b></div>` : ''}${fam ? `<div style="margin-top:6px;opacity:.85">${fam}</div>` : ''}`, ev.clientX, ev.clientY);
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => { tip.hide(); xh.setAttribute('visibility', 'hidden'); });
}

export const timelineLegend = (a) => `<div class="legend">
  <span><i style="color:var(--ice)"></i>Lufttemperatur (Median der Modellfamilien)</span>
  <span><i class="box" style="background:var(--ice);opacity:.3"></i>Modellspanne</span>
  <span><i class="dash"></i>Boden/Oberfläche</span>
  <span><i class="box" style="background:var(--rain)"></i>Regen</span>
  <span><i class="box" style="background:var(--snow);outline:1px solid var(--snow-edge)"></i>Schnee</span>
  <span><i class="box" style="background:var(--night);outline:1px solid var(--line-2)"></i>Nacht</span>
  ${(a.hourly || []).some((r) => r.fzl !== null && r.fzl !== undefined) ? '' : '<span class="dim">Frostgrenze: keine Daten in dieser Betriebsart</span>'}
</div>`;

export function hourlyTable(a) {
  const rows = (a.hourly || []).slice(0, 48);
  return `<div class="scroll"><table class="stack"><thead><tr><th>Zeit</th><th class="n">Luft °C</th><th class="n">Spanne</th><th class="n">Boden °C</th><th class="n">Taupunkt</th><th class="n">Niederschl. mm</th><th class="n">Schnee cm</th><th class="n">Frostgrenze m</th><th>Gefahren</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td data-l="Zeit">${fWdHm(r.time)}</td><td class="n" data-l="Luft °C">${n1(r.temp)}</td><td class="n" data-l="Spanne">${n1(r.tempMin)} … ${n1(r.tempMax)}</td><td class="n" data-l="Boden °C">${n1(r.ground)}</td><td class="n" data-l="Taupunkt">${n1(r.dew)}</td><td class="n" data-l="Niederschlag">${n1(r.precip, 2)}</td><td class="n" data-l="Schnee cm">${n1(r.snow)}</td><td class="n" data-l="Frostgrenze">${n1(r.fzl, 0)}</td><td data-l="Gefahren">${r.hazards.map((h) => esc(HZ[h] || h)).join(', ')}</td></tr>`).join('')}
  </tbody></table></div>`;
}
export { LEVELS };
