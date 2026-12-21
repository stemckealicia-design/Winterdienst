// Atmosphärischer Himmel für den Kopfbereich: abhängig von Tageszeit und aktuellem Wetter.
// Zeichnet ruhig in ein Canvas; Bewegung nur für Niederschlag und Wolkendrift, aus bei „weniger Bewegung“.
const rnd = (seed) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

const SKIES = {
  nightClear: ['#040a17', '#0d1b33', '#1a2c47'],
  nightCloud: ['#0a1322', '#152337', '#233348'],
  twilight: ['#0e1a33', '#2a3d5e', '#6a7894'],
  dayClear: ['#1f4874', '#4d7aa3', '#a6c3da'],
  dayCloud: ['#33455d', '#5a6d85', '#95a6b8'],
  daySnow: ['#3d4e64', '#6d7f95', '#b4c1ce'],
};

export function skyState({ night, twilight, cond, cloud }) {
  const precip = ['snow', 'sleet', 'rain', 'freezing_rain'].includes(cond);
  let sky;
  if (night) sky = !precip && cloud !== 'overcast' && cond !== 'fog' ? 'nightClear' : 'nightCloud';
  else if (twilight) sky = 'twilight';
  else if (cond === 'snow' || cond === 'sleet') sky = 'daySnow';
  else sky = precip || cloud === 'overcast' || cond === 'fog' ? 'dayCloud' : 'dayClear';
  return { sky, night, twilight, cond, stars: sky === 'nightClear', clouds: sky !== 'nightClear' && sky !== 'dayClear' ? 3 : 1 };
}

export function mountSky(canvas, state) {
  const ctx = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0; let h = 0; let dpr = 1; let raf = 0; let last = 0; let stopped = false;
  const R = rnd(7);
  const stars = Array.from({ length: 140 }, () => ({ x: R(), y: R() * 0.62, r: R() * 1.1 + 0.25, a: R() * 0.6 + 0.25 }));
  const puffs = Array.from({ length: 22 }, (_, i) => ({ x: R() * 1.3 - 0.15, y: 0.05 + R() * 0.45, s: 0.12 + R() * 0.22, layer: i % 3 }));
  const ridges = [0.70, 0.78, 0.87].map((base, k) => ({ base, pts: Array.from({ length: 9 }, () => R()), k }));
  const n = state.cond === 'snow' ? 170 : state.cond === 'sleet' ? 140 : ['rain', 'freezing_rain'].includes(state.cond) ? 190 : 0;
  const drops = Array.from({ length: n }, () => ({ x: R(), y: R(), z: 0.35 + R() * 0.65, ph: R() * 6.28 }));

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1); w = Math.max(1, r.width); h = Math.max(1, r.height);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(last);
  }

  function ridge(r, color) {
    ctx.beginPath(); ctx.moveTo(0, h);
    const seg = w / (r.pts.length - 1);
    let px = 0; let py = h * (r.base - r.pts[0] * 0.05);
    ctx.lineTo(px, py);
    for (let i = 1; i < r.pts.length; i++) {
      const x = i * seg; const y = h * (r.base - r.pts[i] * (0.07 - r.k * 0.015));
      ctx.quadraticCurveTo(px + seg / 2, (py + y) / 2 - h * 0.012, x, y); px = x; py = y;
    }
    ctx.lineTo(w, h); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  }

  function draw(t) {
    const [c0, c1, c2] = SKIES[state.sky];
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, c0); g.addColorStop(0.55, c1); g.addColorStop(1, c2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // Lichtquelle: gedämpfter Horizontschein bzw. Mondlicht oben rechts
    const glow = ctx.createRadialGradient(w * 0.82, h * (state.night ? 0.16 : 0.3), 0, w * 0.82, h * 0.3, Math.max(w, h) * 0.55);
    glow.addColorStop(0, state.night ? 'rgba(170,200,240,.10)' : 'rgba(235,242,250,.22)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    if (state.stars) for (const s of stars) { ctx.globalAlpha = s.a; ctx.fillStyle = '#dfe9ff'; ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 6.283); ctx.fill(); }
    if (state.night && state.stars) { // Mond
      // Mondsichel: Kreis minus versetzter Kreis (gerade-ungerade-Regel innerhalb des Mondes)
      const mx = w * 0.86; const my = Math.min(h * 0.17, 64);
      ctx.save(); ctx.globalAlpha = 0.92; ctx.fillStyle = '#e9eef7';
      ctx.beginPath(); ctx.arc(mx, my, 15, 0, 6.283); ctx.clip();
      ctx.beginPath(); ctx.arc(mx, my, 15, 0, 6.283); ctx.arc(mx + 6, my - 4, 13, 0, 6.283); ctx.fill('evenodd');
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    // Wolken: drei Tiefenebenen, weiter entfernte blasser
    const drift = reduce ? 0 : t / 1000;
    for (const p of puffs) {
      if (p.layer >= state.clouds) continue;
      const speed = [0.0018, 0.0028, 0.004][p.layer];
      const x = (((p.x + drift * speed) % 1.4) + 1.4) % 1.4 - 0.2;
      const r = p.s * Math.max(w, 700);
      const cg = ctx.createRadialGradient(x * w, p.y * h, 0, x * w, p.y * h, r);
      const a = state.night ? [0.05, 0.07, 0.09][p.layer] : [0.08, 0.11, 0.14][p.layer];
      cg.addColorStop(0, `rgba(210,222,236,${a})`); cg.addColorStop(1, 'rgba(210,222,236,0)');
      ctx.fillStyle = cg; ctx.beginPath(); ctx.ellipse(x * w, p.y * h, r, r * 0.42, 0, 0, 6.283); ctx.fill();
    }
    // Landschaft: drei Höhenzüge, Schnee bzw. Reif hellt die Kämme auf
    const white = ['snow', 'sleet'].includes(state.cond) || state.frost;
    const cols = state.night
      ? (white ? ['#1d2b40', '#16233a', '#0d1829'] : ['#152238', '#0f1a2d', '#08111f'])
      : (white ? ['#8193a8', '#6a7d93', '#4d5f75'] : ['#46597a', '#34465f', '#223248']);
    ridges.forEach((r, i) => ridge(r, cols[i]));
    if (state.cond === 'fog') {
      for (let i = 0; i < 4; i++) {
        const y = h * (0.6 + i * 0.09); const fg = ctx.createLinearGradient(0, y - 40, 0, y + 40);
        fg.addColorStop(0, 'rgba(200,212,226,0)'); fg.addColorStop(0.5, `rgba(200,212,226,${state.night ? 0.08 : 0.16})`); fg.addColorStop(1, 'rgba(200,212,226,0)');
        ctx.fillStyle = fg; ctx.fillRect(0, y - 40, w, 80);
      }
    }
    // Niederschlag
    if (drops.length) {
      const sec = reduce ? 0 : t / 1000;
      const snow = state.cond === 'snow' || state.cond === 'sleet';
      ctx.lineCap = 'round';
      for (const d of drops) {
        if (snow) {
          const y = ((d.y + sec * 0.035 * d.z) % 1) * h;
          const x = ((d.x + Math.sin(sec * 0.6 + d.ph) * 0.006 + sec * 0.004) % 1) * w;
          ctx.globalAlpha = 0.35 + d.z * 0.55; ctx.fillStyle = '#f2f8ff';
          ctx.beginPath(); ctx.arc(x, y, 0.7 + d.z * 1.9, 0, 6.283); ctx.fill();
        } else {
          const y = ((d.y + sec * 0.55 * d.z) % 1) * h; const x = ((d.x + sec * 0.06 * d.z) % 1) * w;
          ctx.globalAlpha = 0.18 + d.z * 0.32; ctx.strokeStyle = state.cond === 'freezing_rain' ? '#cfeaff' : '#b8cde3'; ctx.lineWidth = 0.7 + d.z * 0.6;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3 * d.z, y + 14 * d.z); ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  function loop(t) {
    if (stopped) return;
    if (t - last > 33) { last = t; draw(t); }
    raf = requestAnimationFrame(loop);
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas);
  const animate = !reduce && (drops.length || state.clouds > 1);
  const vis = () => { cancelAnimationFrame(raf); if (!document.hidden && animate && !stopped) raf = requestAnimationFrame(loop); };
  document.addEventListener('visibilitychange', vis);
  resize(); vis();
  return () => { stopped = true; cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener('visibilitychange', vis); };
}
