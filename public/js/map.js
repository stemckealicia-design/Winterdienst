// Regionale Lagekarte (Canvas, ohne externe Kartenkacheln): Einsatzgebiete mit Stufe, DWD-Radar (gemessen + Nowcast)
// mit Zugrichtung, amtliche Warngebiete. Es wird ausschließlich gezeichnet, was als Daten vorliegt.
import { esc, n1, fHm, when, LV, HZ, tip, cssVar } from './util.js';

const KM = 111.32;
// Radar-Farbskala (mm/h): zwei benachbarte Farbtöne, Deckkraft steigt mit der Intensität
const RAMP = [[0.1, [95, 179, 230, 0.32]], [0.5, [79, 147, 223, 0.5]], [1, [62, 116, 214, 0.64]], [2, [82, 96, 214, 0.74]], [5, [124, 98, 226, 0.84]], [10, [176, 124, 240, 0.92]]];
const rampColor = (mmh) => { let c = null; for (const [t, col] of RAMP) if (mmh >= t) c = col; return c; };
const DIRS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
const dirName = (deg) => DIRS[Math.round(deg / 45) % 8];

export function mountMap(host, data, { places = [], selected = null, onSelect = () => {}, compact = false } = {}) {
  host.innerHTML = `<canvas aria-label="Karte der Einsatzgebiete mit Radar und Warngebieten" role="img"></canvas>
    <div class="map-badge" id="mb"></div>
    <div class="map-legend" id="ml"></div>
    <div class="map-ui" id="mu"></div>
    <div class="map-empty" id="me" hidden></div>`;
  const cv = host.querySelector('canvas'); const ctx = cv.getContext('2d');
  const locs = data.locations || [];
  const radar = data.radar; const warns = data.warnings?.list || [];
  const center = radar?.center || (locs.length ? { lat: locs.reduce((s, l) => s + l.lat, 0) / locs.length, lon: locs.reduce((s, l) => s + l.lon, 0) / locs.length, radiusKm: 60 } : { lat: 52.25, lon: 10.5, radiusKm: 60 });
  const kmLon = KM * Math.cos((center.lat * Math.PI) / 180);
  // Ausschnitt: alle Orte + 18 km Rand, höchstens Radarradius
  const ext = Math.min(center.radiusKm || 80, Math.max(30, ...locs.map((l) => Math.max(Math.abs((l.lat - center.lat) * KM), Math.abs((l.lon - center.lon) * kmLon)) + 18)));
  let W = 0; let Hh = 0; let dpr = 1; let scale = 1; let frame = 0; let playing = false; let timer = 0;

  // Radarbilder dekodieren
  const frames = (radar?.frames || []).map((f) => {
    const bin = atob(f.data); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return { time: f.time, arr, img: null };
  });
  const nowMs = Date.now();
  frame = Math.max(0, frames.reduce((best, f, i) => (Date.parse(f.time) <= nowMs + 150e3 ? i : best), 0));
  function frameImage(f) {
    if (f.img) return f.img;
    const oc = document.createElement('canvas'); oc.width = radar.width; oc.height = radar.height;
    const id = oc.getContext('2d').createImageData(radar.width, radar.height);
    for (let i = 0; i < f.arr.length; i++) {
      const c = rampColor(f.arr[i] * 0.12); if (!c) continue;
      id.data[i * 4] = c[0]; id.data[i * 4 + 1] = c[1]; id.data[i * 4 + 2] = c[2]; id.data[i * 4 + 3] = Math.round(c[3] * 255);
    }
    oc.getContext('2d').putImageData(id, 0, 0); f.img = oc; return oc;
  }
  const P = (lat, lon) => ({ x: W / 2 + (lon - center.lon) * kmLon * scale, y: Hh / 2 - (lat - center.lat) * KM * scale });

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, Hh);
    const ink3 = cssVar('--ink-3'); const ink = cssVar('--ink'); const ink2 = cssVar('--ink-2'); const bg = cssVar('--bg-2'); const line = cssVar('--line-2'); const ice = cssVar('--ice');
    // Entfernungsringe um den Mittelpunkt (Orientierung ohne Kartenhintergrund)
    ctx.strokeStyle = line; ctx.lineWidth = 1; ctx.setLineDash([2, 5]);
    for (const r of [25, 50, 75]) { if (r > ext * 1.4) break; ctx.beginPath(); ctx.arc(W / 2, Hh / 2, r * scale, 0, 6.283); ctx.stroke(); }
    ctx.setLineDash([]);
    // Radar
    if (frames.length && radar.corners) {
      const c = radar.corners; const img = frameImage(frames[frame]);
      const nw = P(c.nw.lat, c.nw.lon); const ne = P(c.ne.lat, c.ne.lon); const sw = P(c.sw.lat, c.sw.lon);
      const o = radar.flip ? sw : nw; const ey = radar.flip ? { x: (nw.x - sw.x) / radar.height, y: (nw.y - sw.y) / radar.height } : { x: (sw.x - nw.x) / radar.height, y: (sw.y - nw.y) / radar.height };
      const ex = { x: (ne.x - nw.x) / radar.width, y: (ne.y - nw.y) / radar.width };
      ctx.save(); ctx.setTransform(dpr * ex.x, dpr * ex.y, dpr * ey.x, dpr * ey.y, dpr * o.x, dpr * o.y);
      ctx.imageSmoothingEnabled = true; ctx.drawImage(img, 0, 0); ctx.restore();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    // Warngebiete
    for (const w of warns) {
      const col = w.winter && w.level !== 'green' ? cssVar(`--lv-${w.level}`) : ink3;
      for (const ring of w.rings) {
        ctx.beginPath(); ring.forEach(([lon, lat], i) => { const p = P(lat, lon); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.closePath();
        ctx.globalAlpha = 0.1; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 0.9; ctx.strokeStyle = col; ctx.lineWidth = 1.6; if (!w.winter) ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      }
    }
    // Zugrichtung
    if (radar?.motion) {
      const a = (radar.motion.towardsDeg * Math.PI) / 180; const len = Math.min(70, 18 + radar.motion.speedKmh);
      const x0 = W / 2 - Math.sin(a) * len / 2; const y0 = Hh / 2 + Math.cos(a) * len / 2; const x1 = W / 2 + Math.sin(a) * len / 2; const y1 = Hh / 2 - Math.cos(a) * len / 2;
      ctx.strokeStyle = ink; ctx.globalAlpha = 0.7; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - Math.sin(a - 0.45) * 11, y1 + Math.cos(a - 0.45) * 11); ctx.moveTo(x1, y1); ctx.lineTo(x1 - Math.sin(a + 0.45) * 11, y1 + Math.cos(a + 0.45) * 11); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // Bezugsorte (inaktiv) und Einsatzgebiete
    ctx.font = '600 12px "Inter Tight", system-ui, sans-serif'; ctx.textBaseline = 'middle';
    // Beschriftung mit einfacher Kollisionsvermeidung (rechts, links, oben, unten)
    const boxes = [];
    const hit = (b) => boxes.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    const label = (text, qx, qy, color, weight, off) => {
      ctx.font = `${weight} 12.5px 'Inter Tight', system-ui, sans-serif`;
      const w = ctx.measureText(text).width; const h = 15;
      const cand = [[qx + off, qy], [qx - off - w, qy], [qx - w / 2, qy - off - 4], [qx - w / 2, qy + off + 4]];
      let [x, y] = cand.find(([cx, cy]) => !hit({ x: cx, y: cy - h / 2, w, h })) || cand[0];
      x = Math.max(4, Math.min(W - w - 4, x));
      boxes.push({ x, y: y - h / 2, w, h });
      ctx.lineWidth = 3.5; ctx.strokeStyle = bg; ctx.lineJoin = 'round'; ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
    };
    const refs = places.filter((p) => !locs.some((l) => l.id === p.id)).map((p) => ({ p, q: P(p.lat, p.lon) })).filter(({ q }) => q.x >= 0 && q.x <= W && q.y >= 0 && q.y <= Hh);
    for (const { q } of refs) {
      ctx.strokeStyle = ink3; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(q.x, q.y, 3.2, 0, 6.283); ctx.stroke();
      boxes.push({ x: q.x - 4, y: q.y - 4, w: 8, h: 8 });
    }
    const pts = locs.map((l) => ({ l, q: P(l.lat, l.lon) }));
    for (const { l, q } of pts) {
      const col = cssVar(`--lv-${l.level || 'none'}`);
      if (l.id === selected) { ctx.strokeStyle = ice; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q.x, q.y, 13, 0, 6.283); ctx.stroke(); }
      ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(q.x, q.y, 9, 0, 6.283); ctx.fill();
      if (l.level) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q.x, q.y, 7, 0, 6.283); ctx.fill(); } else { ctx.strokeStyle = col; ctx.setLineDash([2, 2]); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
      boxes.push({ x: q.x - 10, y: q.y - 10, w: 20, h: 20 });
    }
    ctx.textBaseline = 'middle';
    for (const { l, q } of pts) label(l.name, q.x, q.y, ink, 700, 14);
    for (const { p, q } of refs) label(p.name, q.x, q.y, ink3, 500, 8);
    // Maßstab
    const km = ext > 50 ? 20 : 10; const px = km * scale;
    const bx = 14; const by = Hh - (compact ? 62 : 70);
    ctx.strokeStyle = ink2; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by); ctx.lineTo(bx + px, by); ctx.lineTo(bx + px, by - 4); ctx.stroke();
    ctx.font = '600 11.5px "Inter Tight", system-ui, sans-serif'; ctx.fillStyle = ink2; ctx.textBaseline = 'bottom'; ctx.fillText(`${km} km`, bx + px + 6, by + 1);
    ctx.textBaseline = 'alphabetic';
  }

  function resize() {
    const r = host.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1);
    W = r.width; Hh = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr);
    cv.style.width = `${W}px`; cv.style.height = `${Hh}px`;
    scale = (Math.min(W, Hh - 50) / 2) / ext;
    draw();
  }

  // Bedienleiste
  const mu = host.querySelector('#mu'); const mb = host.querySelector('#mb'); const ml = host.querySelector('#ml'); const me = host.querySelector('#me');
  const badges = [];
  if (!radar) badges.push('<span>Radar: keine Daten</span>');
  else if (radar.stale) badges.push(`<span style="border-color:var(--lv-orange)">Radar veraltet (${esc(fHm(radar.fetchedAt))})</span>`);
  if (radar?.motion) badges.push(`<span>Zug nach ${dirName(radar.motion.towardsDeg)} · ca. ${radar.motion.speedKmh} km/h</span>`);
  if (data.warnings === null) badges.push('<span>Warngebiete: keine Daten</span>');
  else if (data.warnings?.stale) badges.push('<span style="border-color:var(--lv-orange)">Warngebiete veraltet</span>');
  else if (warns.length) badges.push(`<span>${warns.length} amtliche Warnung${warns.length === 1 ? '' : 'en'} (Kreisebene)</span>`);
  mb.innerHTML = badges.join('');
  ml.innerHTML = `<div>Niederschlag (Radar) mm/h</div><div class="ramp">${RAMP.map(([, c]) => `<i style="background:rgba(${c.join(',')})"></i>`).join('')}</div><div class="ticks">${RAMP.map(([t]) => `<span>${n1(t)}</span>`).join('')}</div>`;
  if (compact) ml.hidden = true;
  if (frames.length) {
    mu.innerHTML = `<button type="button" id="mp" aria-label="Radarfilm abspielen"><svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg></button>
      <input type="range" id="mr" min="0" max="${frames.length - 1}" value="${frame}" aria-label="Radarzeitpunkt">
      <span class="t" id="mt"></span>`;
    const mt = mu.querySelector('#mt'); const mr = mu.querySelector('#mr'); const mp = mu.querySelector('#mp');
    const setT = () => {
      const t = Date.parse(frames[frame].time); const d = Math.round((t - Date.now()) / 60e3);
      mt.innerHTML = `${fHm(frames[frame].time)} · ${d > 3 ? `<b>Vorhersage +${d} min</b>` : 'gemessen'}`;
    };
    setT();
    mr.addEventListener('input', () => { frame = Number(mr.value); setT(); draw(); });
    mp.addEventListener('click', () => {
      playing = !playing; mp.innerHTML = playing ? '<svg viewBox="0 0 10 10"><path d="M2 1h2v8H2zM6 1h2v8H6z"/></svg>' : '<svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg>';
      clearInterval(timer);
      if (playing) timer = setInterval(() => { frame = (frame + 1) % frames.length; mr.value = frame; setT(); draw(); }, 450);
    });
  } else {
    mu.innerHTML = '<span class="mute">Kein Radarbild verfügbar – Niederschlag wird nicht dargestellt (keine Ersatzgrafik).</span>';
  }
  if (!locs.length) { me.hidden = false; me.textContent = 'Keine aktiven Einsatzgebiete.'; }

  // Interaktion: Ort antippen = auswählen; Zeiger zeigt Stufe und Radarwert
  const pick = (ev) => {
    const bb = cv.getBoundingClientRect(); const x = ev.clientX - bb.left; const y = ev.clientY - bb.top;
    let best = null; let bd = 22;
    for (const l of locs) { const q = P(l.lat, l.lon); const d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; best = l; } }
    return { best, x, y };
  };
  const radarAt = (x, y) => {
    if (!frames.length || !radar.corners) return null;
    const lat = center.lat - (y - Hh / 2) / (KM * scale); const lon = center.lon + (x - W / 2) / (kmLon * scale);
    const c = radar.corners;
    // Umkehrung der bilinearen Zuordnung (nahezu achsparallel): Anteil zwischen den Kanten
    const u = (lon - (c.nw.lon + c.sw.lon) / 2) / ((c.ne.lon + c.se.lon) / 2 - (c.nw.lon + c.sw.lon) / 2);
    let v = ((c.nw.lat + c.ne.lat) / 2 - lat) / ((c.nw.lat + c.ne.lat) / 2 - (c.sw.lat + c.se.lat) / 2);
    if (radar.flip) v = 1 - v;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
    return frames[frame].arr[Math.floor(v * radar.height) * radar.width + Math.floor(u * radar.width)] * 0.12;
  };
  cv.addEventListener('pointermove', (ev) => {
    const { best, x, y } = pick(ev);
    cv.style.cursor = best ? 'pointer' : 'crosshair';
    if (best) {
      const hz = (best.hazards || []).filter((h) => h.level !== 'green').slice(0, 3);
      tip.show(`<b>${esc(best.name)}</b>${esc(LV[best.level || 'none'].name)} – ${esc(LV[best.level || 'none'].what)}${best.dangerStart ? `<br>Gefahr ab ${esc(when(best.dangerStart))}` : ''}${hz.length ? `<br>${hz.map((h) => esc(HZ[h.hazard] || h.label)).join(', ')}` : ''}${best.complete ? '' : '<br><b style="display:inline">Datenlage unvollständig</b>'}`, ev.clientX, ev.clientY);
      return;
    }
    const v = radarAt(x, y);
    if (v !== null && v >= 0.1) tip.show(`<b>Radar ${fHm(frames[frame].time)}</b>${n1(v)} mm/h`, ev.clientX, ev.clientY); else tip.hide();
  });
  cv.addEventListener('pointerleave', () => tip.hide());
  cv.addEventListener('click', (ev) => { const { best } = pick(ev); if (best) onSelect(best.id); });

  const ro = new ResizeObserver(resize); ro.observe(host);
  resize();
  return { destroy() { clearInterval(timer); ro.disconnect(); }, select(id) { selected = id; draw(); } };
}
